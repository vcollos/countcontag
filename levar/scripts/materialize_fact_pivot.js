#!/usr/bin/env node
import { Pool } from 'pg'

const DATABASE_URL = process.env.DATABASE_URL ?? 'postgresql://ansdashboard:ansdashboard@localhost:5432/ans_dashboard'
const TARGET_VIEW = process.env.FACT_PIVOT_VIEW ?? 'indicadores_metricas_v2'

const pool = new Pool({ connectionString: DATABASE_URL })

const quoteIdent = (value) => `"${String(value).replace(/"/g, '""')}"`

async function getIndicatorCodes() {
  const result = await pool.query(
    `
    SELECT codigo
    FROM dim_indicador
    WHERE ativo IS TRUE
    ORDER BY codigo
    `,
  )
  return result.rows.map((row) => row.codigo).filter(Boolean)
}

async function materializePivot() {
  const codes = await getIndicatorCodes()
  if (!codes.length) {
    throw new Error('Nenhum indicador encontrado em dim_indicador.')
  }

  const RESERVED = new Set([
    'reg_ans',
    'nome_operadora',
    'modalidade',
    'uniodonto',
    'ativa',
    'porte',
    'ano',
    'trimestre',
    'periodo_id',
    'periodo_label',
    'qt_beneficiarios',
  ])

  const beneficiaryExpr = codes.includes('qt_beneficiarios')
    ? `MAX(CASE WHEN di.codigo = 'qt_beneficiarios' THEN b.valor END)`
    : 'NULL::numeric'

  const projections = codes
    .filter((code) => !RESERVED.has(code))
    .map((code) => `MAX(CASE WHEN di.codigo = '${code}' THEN b.valor END) AS ${quoteIdent(code)}`)
    .join(',\n  ')

  const sql = `
  DROP MATERIALIZED VIEW IF EXISTS ${quoteIdent(TARGET_VIEW)} CASCADE;
  CREATE MATERIALIZED VIEW ${quoteIdent(TARGET_VIEW)} AS
  WITH base AS (
    SELECT
      f.valor,
      f.indicador_id,
      o.reg_ans,
      o.nome AS nome_operadora,
      o.modalidade,
      o.porte,
      o.uniodonto,
      o.ativa,
      t.ano,
      t.trimestre,
      t.periodo_id,
      t.periodo_label
    FROM fact_indicador_valor f
    JOIN dim_operadora o ON o.operadora_id = f.operadora_id
    JOIN dim_tempo t ON t.tempo_id = f.tempo_id
    WHERE f.versao_regra = (
      SELECT MAX(r.versao_regra)
      FROM indicador_regra r
      WHERE r.indicador_id = f.indicador_id
    )
  )
  SELECT
    b.reg_ans,
    b.nome_operadora,
    b.modalidade,
    b.uniodonto,
    b.ativa,
    ${beneficiaryExpr} AS qt_beneficiarios,
    b.porte,
    b.ano,
    b.trimestre,
    NULL::date AS periodo_raw,
    b.periodo_id,
    COALESCE(b.periodo_label, CONCAT(b.ano, 'T', b.trimestre)) AS periodo,
    ROW_NUMBER() OVER (PARTITION BY b.reg_ans, b.ano ORDER BY b.trimestre DESC) AS trimestre_rank,
    ${projections}
  FROM base b
  JOIN dim_indicador di ON di.indicador_id = b.indicador_id
  GROUP BY
    b.reg_ans,
    b.nome_operadora,
    b.modalidade,
    b.uniodonto,
    b.ativa,
    b.porte,
    b.ano,
    b.trimestre,
    b.periodo_id,
    b.periodo_label;

  CREATE UNIQUE INDEX ${quoteIdent(`${TARGET_VIEW}_pk`)}
    ON ${quoteIdent(TARGET_VIEW)} (reg_ans, ano, trimestre);

  CREATE INDEX ${quoteIdent(`${TARGET_VIEW}_periodo_idx`)}
    ON ${quoteIdent(TARGET_VIEW)} (ano DESC, trimestre DESC);

  CREATE INDEX ${quoteIdent(`${TARGET_VIEW}_nome_operadora_idx`)}
    ON ${quoteIdent(TARGET_VIEW)} (nome_operadora);
  `

  await pool.query(sql)
}

materializePivot()
  .then(() => {
    console.log('[fact-pivot] Materialized view criada com sucesso.')
  })
  .catch((err) => {
    console.error('[fact-pivot] Falha ao criar materialized view', err)
    process.exitCode = 1
  })
  .finally(async () => {
    await pool.end()
  })
