import { Pool } from 'pg'
import { buildExpressionFromTokens, parseDatasetView, quoteIdentifier } from '../server/indicatorUtils.js'

const DATABASE_URL = process.env.DATABASE_URL ?? 'postgresql://ansdashboard:ansdashboard@localhost:5432/ans_dashboard'
const SOURCE_VIEW = process.env.METRICS_SOURCE_VIEW ?? 'public.demonstracoes_contabeis'
const TARGET_VIEW = process.env.METRICS_VIEW ?? 'indicadores_metricas'
const INCLUDE_PUBLISHED_CUSTOM = String(process.env.INCLUDE_PUBLISHED_CUSTOM ?? '') === '1'

async function getViewColumns(pool, viewName) {
  const { schema, table } = parseDatasetView(viewName, SOURCE_VIEW)
  const result = await pool.query(
    `
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = $1 AND table_name = $2
      ORDER BY ordinal_position
    `,
    [schema, table],
  )
  return result.rows.map((row) => row.column_name)
}

const parseJsonField = (value, fallback) => {
  if (value === null || value === undefined) return fallback
  if (typeof value === 'object') return value
  try {
    return JSON.parse(value)
  } catch {
    return fallback
  }
}

async function materialize() {
  const pool = new Pool({ connectionString: DATABASE_URL })
  try {
    console.log(`[materialize] Conectando em ${DATABASE_URL}`)
    const columns = []
    if (INCLUDE_PUBLISHED_CUSTOM) {
      console.log('[materialize] Carregando indicadores publicados para materializar...')
      try {
        const rows = await pool.query('SELECT * FROM indicadores_custom WHERE published IS TRUE')
        const allowedColumns = await getViewColumns(pool, SOURCE_VIEW)
        const sourceViewParsed = parseDatasetView(SOURCE_VIEW, SOURCE_VIEW)
        rows.rows.forEach((row) => {
          const datasetView = row.dataset_view ?? SOURCE_VIEW
          const parsed = parseDatasetView(datasetView, SOURCE_VIEW)
          if (parsed.table !== sourceViewParsed.table) {
            console.warn(`[materialize] Ignorando indicador ${row.slug || row.id} (dataset_view diferente de ${SOURCE_VIEW})`)
            return
          }
          const tokens = parseJsonField(row.formula_tokens, [])
          const serieConfig = parseJsonField(row.serie_config, {})
          try {
            const expression = buildExpressionFromTokens(tokens, allowedColumns, {
              allowAccountTokens: datasetView.includes('demonstracoes_contabeis'),
              accountValueColumn: serieConfig?.accountValueColumn ?? 'vl_saldo_final',
              columnPrefix: 'base.',
            })
            const columnName = row.slug || row.nome || `custom_${row.id}`
            columns.push(`(${expression}) AS ${quoteIdentifier(columnName)}`)
          } catch (err) {
            console.warn(`[materialize] Indicador ${row.slug || row.id} ignorado (${err.message})`)
          }
        })
      } catch (err) {
        console.warn('[materialize] Falha ao carregar indicadores customizados; prosseguindo apenas com base.', err)
      }
    }
    const projection = columns.length ? `,\n  ${columns.join(',\n  ')}` : ''
    await pool.query(`DROP MATERIALIZED VIEW IF EXISTS ${TARGET_VIEW} CASCADE`)
    console.log(`[materialize] Criando materialized view ${TARGET_VIEW} a partir de ${SOURCE_VIEW}...`)
    await pool.query(`
      CREATE MATERIALIZED VIEW ${TARGET_VIEW} AS
      SELECT
        base.*${projection}
      FROM ${SOURCE_VIEW} base
    `)
    console.log('[materialize] Criando índices...')
    await pool.query(`CREATE UNIQUE INDEX ${TARGET_VIEW}_pk ON ${TARGET_VIEW} (reg_ans, ano, trimestre)`)
    await pool.query(`CREATE INDEX ${TARGET_VIEW}_periodo_idx ON ${TARGET_VIEW} (ano DESC, trimestre DESC)`)
    await pool.query(`CREATE INDEX ${TARGET_VIEW}_nome_operadora_idx ON ${TARGET_VIEW} (nome_operadora)`)
    console.log('[materialize] Finalizado com sucesso.')
  } catch (err) {
    console.error('[materialize] Falha ao gerar materialized view', err)
    process.exitCode = 1
  } finally {
    await pool.end()
  }
}

materialize()
