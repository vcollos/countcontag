#!/usr/bin/env node
import { createClient as createClickhouseClient } from '@clickhouse/client'
import pg from 'pg'
import crypto from 'crypto'

const POSTGRES_URL = process.env.DATABASE_URL ?? 'postgresql://ansdashboard:ansdashboard@localhost:5433/ans_db'
const CLICKHOUSE_URL = process.env.CLICKHOUSE_URL ?? 'http://localhost:8123'
const CLICKHOUSE_USER = process.env.CLICKHOUSE_USER ?? 'default'
const CLICKHOUSE_PASSWORD = process.env.CLICKHOUSE_PASSWORD ?? ''
const CLICKHOUSE_DATABASE = process.env.CLICKHOUSE_DATABASE ?? 'ans_dashboard'

const ch = createClickhouseClient({
  url: CLICKHOUSE_URL,
  username: CLICKHOUSE_USER,
  password: CLICKHOUSE_PASSWORD,
  database: CLICKHOUSE_DATABASE,
})

const pgPool = new pg.Pool({ connectionString: POSTGRES_URL })

const asJsonString = (value, fallback = {}) => {
  if (value === null || value === undefined) return JSON.stringify(fallback)
  if (typeof value === 'string') return value
  return JSON.stringify(value)
}

async function migrateIndicators() {
  const result = await pgPool.query('SELECT * FROM indicadores_custom')
  const rows = result.rows
  if (!rows.length) {
    console.log('[meta-migrate] Nenhum indicador custom no Postgres.')
    return
  }
  console.log(`[meta-migrate] Migrando ${rows.length} indicadores custom...`)
  const records = rows.map((row) => {
    const now = new Date().toISOString().replace('T', ' ').replace('Z', '')
    return {
      id: crypto.randomUUID(),
      slug: row.slug ?? '',
      code: row.code ?? '',
      nome: row.nome ?? '',
      descricao: row.descricao ?? '',
      dataset_view: row.dataset_view ?? '',
      formula_tokens: asJsonString(row.formula_tokens, []),
      formula_display: row.formula_display ?? '',
      filtros_default: asJsonString(row.filtros_default, {}),
      serie_config: asJsonString(row.serie_config, {}),
      formato_valor: row.formato_valor ?? '',
      trend: row.trend ?? '',
      show_in_catalog: row.show_in_catalog === false ? 0 : 1,
      show_in_cards: row.show_in_cards ? 1 : 0,
      system_base: row.system_base ? 1 : 0,
      published: row.published ? 1 : 0,
      created_at: row.created_at ? row.created_at.toISOString().replace('T', ' ').replace('Z', '') : now,
      updated_at: row.updated_at ? row.updated_at.toISOString().replace('T', ' ').replace('Z', '') : now,
    }
  })
  await ch.insert({
    table: 'indicadores_custom',
    values: records,
    format: 'JSONEachRow',
  })
  console.log('[meta-migrate] Indicadores migrados.')
}

async function migrateCharts() {
  const result = await pgPool.query('SELECT * FROM charts_custom')
  const rows = result.rows
  if (!rows.length) {
    console.log('[meta-migrate] Nenhum chart custom no Postgres.')
    return
  }
  console.log(`[meta-migrate] Migrando ${rows.length} charts custom...`)
  const records = rows.map((row) => {
    const now = new Date().toISOString().replace('T', ' ').replace('Z', '')
    return {
      id: crypto.randomUUID(),
      slug: row.slug ?? '',
      titulo: row.titulo ?? '',
      subtitulo: row.subtitulo ?? '',
      tipo: row.tipo ?? 'line',
      col_span: row.col_span ?? 1,
      layout_order: row.layout_order ?? 0,
      series: asJsonString(row.series, []),
      filtros: asJsonString(row.filtros, {}),
      published: row.published ? 1 : 0,
      created_at: row.created_at ? row.created_at.toISOString().replace('T', ' ').replace('Z', '') : now,
      updated_at: row.updated_at ? row.updated_at.toISOString().replace('T', ' ').replace('Z', '') : now,
    }
  })
  await ch.insert({
    table: 'charts_custom',
    values: records,
    format: 'JSONEachRow',
  })
  console.log('[meta-migrate] Charts migrados.')
}

async function main() {
  try {
    console.log('[meta-migrate] Iniciando migração PG -> ClickHouse')
    await migrateIndicators()
    await migrateCharts()
    console.log('[meta-migrate] Concluído.')
  } catch (err) {
    console.error('[meta-migrate] Falha', err)
    process.exitCode = 1
  } finally {
    await pgPool.end()
    await ch.close()
  }
}

main()
