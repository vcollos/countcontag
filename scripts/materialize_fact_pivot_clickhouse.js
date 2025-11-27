#!/usr/bin/env node
import { createClient } from '@clickhouse/client'

const CLICKHOUSE_URL = process.env.CLICKHOUSE_URL ?? 'http://localhost:8123'
const CLICKHOUSE_USER = process.env.CLICKHOUSE_USER ?? 'default'
const CLICKHOUSE_PASSWORD = process.env.CLICKHOUSE_PASSWORD ?? ''
const CLICKHOUSE_DATABASE = process.env.CLICKHOUSE_DATABASE ?? 'ans_dashboard'

// Fonte padrão (view wide) ou fato
const SOURCE_VIEW = process.env.CH_PIVOT_SOURCE ?? 'indicadores_curados'
const TARGET_VIEW = process.env.CH_PIVOT_VIEW ?? 'indicadores_metricas_v2'
const PIVOT_FROM_FACT = String(process.env.CH_PIVOT_FROM_FACT ?? '') === '1'
const FACT_TABLE = process.env.CH_FACT_TABLE ?? 'fact_indicador_valor'
const DIM_OPERADORA = process.env.CH_DIM_OPERADORA ?? 'dim_operadora'
const DIM_TEMPO = process.env.CH_DIM_TEMPO ?? 'dim_tempo'
const DIM_INDICADOR = process.env.CH_DIM_INDICADOR ?? 'dim_indicador'

const quoteIdent = (v) => `"${String(v).replace(/"/g, '""')}"`

async function buildPivotFromFact(client) {
  const result = await client.query({
    query: `
      SELECT codigo
      FROM ${DIM_INDICADOR}
      WHERE ativo = 1
      ORDER BY codigo
    `,
    format: 'JSONEachRow',
  })
  const rows = await result.json()
  if (!rows.length) {
    throw new Error('Nenhum indicador em dim_indicador para pivotar.')
  }
  const selectFragments = rows
    .map(
      (row) =>
        `argMaxIf(f.valor, f.calculado_em, di.codigo = '${row.codigo}') AS ${quoteIdent(row.codigo)}`,
    )
    .join(',\n      ')
  const query = `
    CREATE OR REPLACE VIEW ${TARGET_VIEW} AS
    SELECT
      o.reg_ans,
      o.nome AS nome_operadora,
      o.modalidade,
      o.uniodonto,
      o.ativa,
      o.porte,
      toInt32(0) AS qt_beneficiarios,
      t.ano,
      t.trimestre,
      (t.ano * 10 + t.trimestre) AS periodo_id,
      concat(toString(t.ano), 'T', toString(t.trimestre)) AS periodo,
      row_number() OVER (PARTITION BY o.reg_ans, t.ano ORDER BY t.trimestre DESC) AS trimestre_rank,
      ${selectFragments}
    FROM ${FACT_TABLE} f
    JOIN ${DIM_INDICADOR} di ON di.indicador_id = f.indicador_id
    JOIN ${DIM_OPERADORA} o ON cityHash64(toString(o.reg_ans)) = f.operadora_id
    JOIN ${DIM_TEMPO} t ON cityHash64(concat(toString(t.ano), '_', toString(t.trimestre))) = f.tempo_id
    GROUP BY
      o.reg_ans,
      o.nome,
      o.modalidade,
      o.uniodonto,
      o.ativa,
      o.porte,
      t.ano,
      t.trimestre
  `
  await client.command({ query })
}

async function buildSimplePivot(client) {
  await client.command({
    query: `
      CREATE OR REPLACE VIEW ${TARGET_VIEW} AS
      SELECT *
      FROM ${SOURCE_VIEW}
    `,
  })
}

async function main() {
  const client = createClient({
    url: CLICKHOUSE_URL,
    username: CLICKHOUSE_USER,
    password: CLICKHOUSE_PASSWORD,
    database: CLICKHOUSE_DATABASE,
  })
  try {
    console.log(`[ch:pivot] conectando em ${CLICKHOUSE_URL} db=${CLICKHOUSE_DATABASE}`)
    if (PIVOT_FROM_FACT) {
      console.log('[ch:pivot] gerando pivot a partir do fato')
      await buildPivotFromFact(client)
    } else {
      console.log('[ch:pivot] gerando pivot simples da view wide')
      await buildSimplePivot(client)
    }
    console.log(`[ch:pivot] view ${TARGET_VIEW} criada`)
  } catch (err) {
    console.error('[ch:pivot] falha ao criar pivot', err)
    process.exitCode = 1
  } finally {
    await client.close()
  }
}

main()
