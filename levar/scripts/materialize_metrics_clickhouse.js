#!/usr/bin/env node
import { createClient } from '@clickhouse/client'

const CLICKHOUSE_URL = process.env.CLICKHOUSE_URL ?? 'http://localhost:8123'
const CLICKHOUSE_USER = process.env.CLICKHOUSE_USER ?? 'default'
const CLICKHOUSE_PASSWORD = process.env.CLICKHOUSE_PASSWORD ?? ''
const CLICKHOUSE_DATABASE = process.env.CLICKHOUSE_DATABASE ?? 'ans_dashboard'
const SOURCE_VIEW = process.env.CH_SOURCE_VIEW ?? 'indicadores_curados'
const TARGET_VIEW = process.env.CH_METRICS_VIEW ?? 'indicadores_metricas'

async function main() {
  const client = createClient({
    url: CLICKHOUSE_URL,
    username: CLICKHOUSE_USER,
    password: CLICKHOUSE_PASSWORD,
    database: CLICKHOUSE_DATABASE,
  })
  try {
    console.log(`[ch:materialize] conectando em ${CLICKHOUSE_URL} db=${CLICKHOUSE_DATABASE}`)
    await client.command({
      query: `
        CREATE OR REPLACE VIEW ${TARGET_VIEW} AS
        SELECT * FROM ${SOURCE_VIEW}
      `,
    })
    console.log(`[ch:materialize] view ${TARGET_VIEW} criada a partir de ${SOURCE_VIEW}`)
  } catch (err) {
    console.error('[ch:materialize] falha ao materializar', err)
    process.exitCode = 1
  } finally {
    await client.close()
  }
}

main()
