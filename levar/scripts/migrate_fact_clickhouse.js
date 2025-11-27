#!/usr/bin/env node
import { createClient } from '@clickhouse/client'

const CLICKHOUSE_URL = process.env.CLICKHOUSE_URL ?? 'http://localhost:8123'
const CLICKHOUSE_USER = process.env.CLICKHOUSE_USER ?? 'default'
const CLICKHOUSE_PASSWORD = process.env.CLICKHOUSE_PASSWORD ?? ''
const CLICKHOUSE_DATABASE = process.env.CLICKHOUSE_DATABASE ?? 'ans_dashboard'
const SOURCE_VIEW = process.env.CH_PIVOT_SOURCE ?? 'indicadores_curados'
const FACT_TABLE = process.env.CH_FACT_TABLE ?? 'fact_indicador_valor'
const DIM_TEMPO = process.env.CH_DIM_TEMPO ?? 'dim_tempo'
const DIM_OPERADORA = process.env.CH_DIM_OPERADORA ?? 'dim_operadora'
const DIM_INDICADOR = process.env.CH_DIM_INDICADOR ?? 'dim_indicador'
const DEFAULT_VERSAO = parseInt(process.env.CH_INDICATOR_VERSION ?? '1', 10)

async function main() {
  const client = createClient({
    url: CLICKHOUSE_URL,
    username: CLICKHOUSE_USER,
    password: CLICKHOUSE_PASSWORD,
    database: CLICKHOUSE_DATABASE,
  })

  try {
    console.log(`[ch:migrate-fact] conectando em ${CLICKHOUSE_URL} db=${CLICKHOUSE_DATABASE}`)

    // Dim tempo
    await client.command({
      query: `
        INSERT INTO ${DIM_TEMPO} (ano, trimestre, periodo_id, periodo_label)
        SELECT DISTINCT
          ano,
          trimestre,
          (ano * 10 + trimestre) AS periodo_id,
          concat(toString(ano),'T',toString(trimestre)) AS periodo_label
        FROM ${SOURCE_VIEW}
      `,
    })
    console.log('[ch:migrate-fact] dim_tempo atualizada')

    // Dim operadora
    await client.command({
      query: `
        INSERT INTO ${DIM_OPERADORA} (reg_ans, nome, modalidade, porte, uniodonto, ativa)
        SELECT DISTINCT
          reg_ans,
          nome_operadora,
          modalidade,
          porte,
          toUInt8(coalesce(uniodonto,0)) AS uniodonto,
          toUInt8(coalesce(ativa,0)) AS ativa
        FROM ${SOURCE_VIEW}
      `,
    })
    console.log('[ch:migrate-fact] dim_operadora atualizada')

    // Dim indicador (uma linha por coluna numérica)
    const colsResult = await client.query({
      query: `
        SELECT name
        FROM system.columns
        WHERE database = {db:String} AND table = {tbl:String}
          AND type NOT ILIKE 'String%'
          AND name NOT IN ('reg_ans','nome_operadora','modalidade','uniodonto','ativa','qt_beneficiarios','porte','ano','trimestre','periodo_raw','periodo_id','periodo','trimestre_rank')
        ORDER BY position
      `,
      format: 'JSONEachRow',
      query_params: { db: CLICKHOUSE_DATABASE, tbl: SOURCE_VIEW },
    })
    const cols = await colsResult.json()
    for (const row of cols) {
      const code = row.name
      await client.command({
        query: `
          INSERT INTO ${DIM_INDICADOR} (indicador_id, codigo, nome, categoria, ativo)
          VALUES (
            cityHash64({code:String}),
            {code:String},
            {code:String},
            'legacy',
            1
          )
        `,
        query_params: { code },
      })
    }
    console.log('[ch:migrate-fact] dim_indicador atualizada')

    // Fact: pivot wide -> linhas
    const pivotCols = cols.map((c) => c.name)
    if (pivotCols.length === 0) {
      console.log('[ch:migrate-fact] nenhuma coluna numérica encontrada para migrar')
    } else {
      const unions = pivotCols
        .map(
          (col) => `
        SELECT
          cityHash64('${col}') AS indicador_id,
          cityHash64(toString(reg_ans)) AS operadora_id,
          cityHash64(toString(ano) || '_' || toString(trimestre)) AS tempo_id,
          toDecimal64(${col}, 6) AS valor,
          ${DEFAULT_VERSAO} AS versao_regra
        FROM ${SOURCE_VIEW}
        WHERE ${col} IS NOT NULL`,
        )
        .join('\nUNION ALL\n')

      await client.command({
        query: `
          INSERT INTO ${FACT_TABLE} (indicador_id, operadora_id, tempo_id, valor, versao_regra)
          ${unions}
        `,
      })
      console.log(`[ch:migrate-fact] fato atualizado com ${pivotCols.length} indicadores`)
    }
  } catch (err) {
    console.error('[ch:migrate-fact] falha', err)
    process.exitCode = 1
  }
}

main()
