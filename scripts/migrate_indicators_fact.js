#!/usr/bin/env node
import { Pool } from 'pg'

const DATABASE_URL = process.env.DATABASE_URL ?? 'postgresql://ansdashboard:ansdashboard@localhost:5432/ans_dashboard'
const SOURCE_VIEW = process.env.METRICS_VIEW ?? 'public.indicadores_metricas'
const FACT_SOURCE = process.env.FACT_SOURCE ?? 'migration:indicadores_metricas'

const METADATA_COLUMNS = new Set([
  'reg_ans',
  'nome_operadora',
  'operadora',
  'modalidade',
  'porte',
  'uniodonto',
  'ativa',
  'ano',
  'trimestre',
  'periodo',
  'periodo_id',
  'periodo_label',
  'trimestre_rank',
  'beneficiarios',
  'arquivo_origem',
  'data',
  'id',
])

const NUMERIC_TYPES = new Set(['integer', 'bigint', 'smallint', 'numeric', 'double precision', 'real', 'decimal'])

const pool = new Pool({ connectionString: DATABASE_URL })

const quoteIdent = (value) => `"${String(value).replace(/"/g, '""')}"`

function parseDatasetView(viewName) {
  if (!viewName) return { schema: 'public', table: viewName, qualified: quoteIdent(viewName) }
  const clean = viewName.replace(/"/g, '')
  if (clean.includes('.')) {
    const [schema, table] = clean.split('.')
    return {
      schema: schema || 'public',
      table,
      qualified: `${quoteIdent(schema || 'public')}.${quoteIdent(table)}`,
    }
  }
  return { schema: 'public', table: clean, qualified: quoteIdent(clean) }
}

function titleize(value) {
  return value
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

async function ensureStarSchema() {
  const sql = `
    CREATE TABLE IF NOT EXISTS public.dim_operadora (
      operadora_id BIGSERIAL PRIMARY KEY,
      reg_ans BIGINT UNIQUE NOT NULL,
      nome TEXT,
      modalidade TEXT,
      porte TEXT,
      uniodonto BOOLEAN,
      ativa BOOLEAN,
      created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.dim_tempo (
      tempo_id BIGSERIAL PRIMARY KEY,
      ano SMALLINT NOT NULL,
      trimestre SMALLINT NOT NULL,
      periodo_label TEXT,
      periodo_id INTEGER,
      UNIQUE (ano, trimestre)
    );

    CREATE INDEX IF NOT EXISTS idx_dim_tempo_periodo_id ON public.dim_tempo (periodo_id);

    CREATE TABLE IF NOT EXISTS public.dim_indicador (
      indicador_id BIGSERIAL PRIMARY KEY,
      codigo TEXT UNIQUE NOT NULL,
      nome TEXT,
      unidade TEXT,
      categoria TEXT,
      ativo BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.indicador_regra (
      regra_id BIGSERIAL PRIMARY KEY,
      indicador_id BIGINT NOT NULL REFERENCES public.dim_indicador(indicador_id) ON DELETE CASCADE,
      versao_regra INTEGER NOT NULL,
      expressao_sql TEXT NOT NULL,
      valido_desde DATE DEFAULT CURRENT_DATE,
      valido_ate DATE,
      publicado BOOLEAN NOT NULL DEFAULT TRUE,
      criado_em TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
      criado_por TEXT,
      UNIQUE (indicador_id, versao_regra)
    );

    CREATE TABLE IF NOT EXISTS public.fact_indicador_valor (
      indicador_valor_id BIGSERIAL PRIMARY KEY,
      indicador_id BIGINT NOT NULL REFERENCES public.dim_indicador(indicador_id) ON DELETE CASCADE,
      operadora_id BIGINT NOT NULL REFERENCES public.dim_operadora(operadora_id) ON DELETE CASCADE,
      tempo_id BIGINT NOT NULL REFERENCES public.dim_tempo(tempo_id) ON DELETE CASCADE,
      valor NUMERIC(18,6),
      versao_regra INTEGER NOT NULL,
      calculado_em TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
      fonte TEXT,
      UNIQUE (indicador_id, operadora_id, tempo_id, versao_regra)
    );

    CREATE INDEX IF NOT EXISTS idx_fact_indicador_operadora_tempo
      ON public.fact_indicador_valor (operadora_id, tempo_id);

    CREATE INDEX IF NOT EXISTS idx_fact_indicador_tempo
      ON public.fact_indicador_valor (indicador_id, tempo_id);
  `
  await pool.query(sql)
}

async function ensureOperators(qualifiedView) {
  await pool.query(
    `
    INSERT INTO dim_operadora (reg_ans, nome, modalidade, porte, uniodonto, ativa)
    SELECT
      reg_ans,
      MIN(nome_operadora) AS nome,
      MIN(modalidade) AS modalidade,
      MIN(porte) AS porte,
      BOOL_OR(COALESCE(uniodonto, FALSE)) AS uniodonto,
      BOOL_OR(COALESCE(ativa, FALSE)) AS ativa
    FROM ${qualifiedView}
    WHERE reg_ans IS NOT NULL
    GROUP BY reg_ans
    ON CONFLICT (reg_ans) DO UPDATE SET
      nome = COALESCE(EXCLUDED.nome, dim_operadora.nome),
      modalidade = COALESCE(EXCLUDED.modalidade, dim_operadora.modalidade),
      porte = COALESCE(EXCLUDED.porte, dim_operadora.porte),
      uniodonto = COALESCE(EXCLUDED.uniodonto, dim_operadora.uniodonto),
      ativa = COALESCE(EXCLUDED.ativa, dim_operadora.ativa),
      updated_at = NOW()
    `,
  )
}

async function ensurePeriods(qualifiedView) {
  await pool.query(
    `
    INSERT INTO dim_tempo (ano, trimestre, periodo_label, periodo_id)
    SELECT DISTINCT
      ano,
      trimestre,
      CONCAT(ano, 'T', trimestre) AS periodo_label,
      (ano * 10 + trimestre) AS periodo_id
    FROM ${qualifiedView}
    WHERE ano IS NOT NULL AND trimestre IS NOT NULL
    ON CONFLICT (ano, trimestre) DO UPDATE SET
      periodo_label = EXCLUDED.periodo_label,
      periodo_id = EXCLUDED.periodo_id
    `,
  )
}

async function getIndicatorColumns({ schema, table }) {
  const result = await pool.query(
    `
    SELECT
      a.attname AS column_name,
      format_type(a.atttypid, a.atttypmod) AS data_type
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = $1
      AND c.relname = $2
      AND a.attnum > 0
      AND a.attisdropped = FALSE
    ORDER BY a.attnum
    `,
    [schema, table],
  )
  return result.rows.filter((row) => {
    const type = String(row.data_type).toLowerCase().split('(')[0].trim()
    return NUMERIC_TYPES.has(type) && !METADATA_COLUMNS.has(row.column_name)
  })
}

async function upsertIndicator(columnName) {
  const code = columnName
  const name = titleize(columnName)
  const result = await pool.query(
    `
    INSERT INTO dim_indicador (codigo, nome, categoria, ativo)
    VALUES ($1, $2, $3, TRUE)
    ON CONFLICT (codigo) DO UPDATE SET
      nome = COALESCE(EXCLUDED.nome, dim_indicador.nome),
      categoria = COALESCE(EXCLUDED.categoria, dim_indicador.categoria),
      ativo = TRUE,
      updated_at = NOW()
    RETURNING indicador_id
    `,
    [code, name, 'legacy'],
  )
  return result.rows[0].indicador_id
}

async function ensureRule(indicadorId, columnName) {
  const expression = quoteIdent(columnName)
  await pool.query(
    `
    INSERT INTO indicador_regra (indicador_id, versao_regra, expressao_sql, publicado)
    VALUES ($1, 1, $2, TRUE)
    ON CONFLICT (indicador_id, versao_regra) DO UPDATE SET
      expressao_sql = EXCLUDED.expressao_sql,
      valido_ate = NULL
    `,
    [indicadorId, expression],
  )
}

async function migrateIndicatorValues(indicadorId, columnName, qualifiedView) {
  const column = quoteIdent(columnName)
  const result = await pool.query(
    `
    INSERT INTO fact_indicador_valor (
      indicador_id,
      operadora_id,
      tempo_id,
      valor,
      versao_regra,
      fonte
    )
    SELECT
      $1 AS indicador_id,
      o.operadora_id,
      t.tempo_id,
      src.${column} AS valor,
      1 AS versao_regra,
      $2 AS fonte
    FROM ${qualifiedView} src
    JOIN dim_operadora o ON o.reg_ans = src.reg_ans
    JOIN dim_tempo t ON t.ano = src.ano AND t.trimestre = src.trimestre
    WHERE src.${column} IS NOT NULL
    ON CONFLICT (indicador_id, operadora_id, tempo_id, versao_regra) DO UPDATE SET
      valor = EXCLUDED.valor,
      calculado_em = NOW(),
      fonte = EXCLUDED.fonte
    `,
    [indicadorId, FACT_SOURCE],
  )
  return result.rowCount ?? 0
}

async function main() {
  console.log('[migrate] Iniciando migração para fact_indicador_valor...')
  await ensureStarSchema()
  const parsedView = parseDatasetView(SOURCE_VIEW)
  console.log(`[migrate] Fonte: ${parsedView.qualified}`)
  await pool.query(`SELECT 1 FROM ${parsedView.qualified} LIMIT 1`)

  await ensureOperators(parsedView.qualified)
  await ensurePeriods(parsedView.qualified)

  const indicatorColumns = await getIndicatorColumns(parsedView)
  console.log(`[migrate] ${indicatorColumns.length} colunas numéricas serão migradas.`)

  for (const { column_name: columnName } of indicatorColumns) {
    const indicadorId = await upsertIndicator(columnName)
    await ensureRule(indicadorId, columnName)
    const affected = await migrateIndicatorValues(indicadorId, columnName, parsedView.qualified)
    console.log(`[migrate] ${columnName} -> indicador_id=${indicadorId} (+${affected} linhas)`)
  }

  console.log('[migrate] Concluído.')
}

main()
  .catch((err) => {
    console.error('[migrate] Falha na migração', err)
    process.exitCode = 1
  })
  .finally(async () => {
    await pool.end()
  })
