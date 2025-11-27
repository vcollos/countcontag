import express from 'express'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import dotenv from 'dotenv'
import { createClient as createClickhouseClient } from '@clickhouse/client'
import { runAgent } from './agentRunner.js'
import { ALLOWED_OPERATORS, buildExpressionFromTokens, parseDatasetView, quoteIdentifier, slugify } from './indicatorUtils.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// Carrega .env.local e .env por padrão
dotenv.config({ path: path.resolve(process.cwd(), '.env.local') })
dotenv.config()

const PORT = process.env.SERVER_PORT ?? process.env.PORT ?? 4000
const CLICKHOUSE_URL = process.env.CLICKHOUSE_URL ?? null
const CLICKHOUSE_USER = process.env.CLICKHOUSE_USER ?? 'default'
const CLICKHOUSE_PASSWORD = process.env.CLICKHOUSE_PASSWORD ?? ''
const CLICKHOUSE_DATABASE = process.env.CLICKHOUSE_DATABASE ?? 'ans_dashboard'
const EXPORT_SQL_PATH = path.resolve(__dirname, '../db/export_indicadores.sql')
const DEFAULT_DATASET_VIEW = process.env.DATASET_VIEW ?? 'indicadores_metricas_v2'
const DEMONSTRACOES_VIEW = 'demonstracoes_contabeis'
const ACCOUNT_LOOKUP_TABLE = process.env.ACCOUNT_TABLE ?? 'demonstracoes_contabeis'

const ch = CLICKHOUSE_URL
  ? createClickhouseClient({
      url: CLICKHOUSE_URL,
      username: CLICKHOUSE_USER,
      password: CLICKHOUSE_PASSWORD,
      database: CLICKHOUSE_DATABASE,
    })
  : null

const exportQuery = fs.readFileSync(EXPORT_SQL_PATH, 'utf8').trim().replace(/;[\s]*$/, '')
const viewColumnsCache = new Map()

async function chQueryRows(query, params = {}) {
  const result = await ch.query({ query, format: 'JSONEachRow', query_params: params })
  return result.json()
}

async function chExec(query, params = {}) {
  await ch.command({ query, query_params: params })
}

function formatCsvValue(value) {
  if (value === null || value === undefined) return ''
  const str = typeof value === 'string' ? value : String(value)
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

function buildCsv(result) {
  const headers = result.fields.map((field) => field.name)
  const lines = [headers.join(',')]
  for (const row of result.rows) {
    lines.push(headers.map((key) => formatCsvValue(row[key])).join(','))
  }
  return lines.join('\n')
}

const app = express()
app.use(express.json({ limit: '5mb' }))

async function getViewColumns(viewName = DEFAULT_DATASET_VIEW) {
  if (viewColumnsCache.has(viewName)) return viewColumnsCache.get(viewName)
  const { schema, table } = parseDatasetView(viewName)
  if (!table) throw new Error('Nome da view inválido')
  const result = await ch.query({
    query: `
      SELECT name
      FROM system.columns
      WHERE database = {db:String} AND table = {tbl:String}
      ORDER BY position
    `,
    format: 'JSONEachRow',
    query_params: { db: CLICKHOUSE_DATABASE, tbl: table },
  })
  const rows = await result.json()
  const columns = rows.map((row) => row.name)
  viewColumnsCache.set(viewName, columns)
  return columns
}

async function searchAccounts(query = '') {
  const like = `${query}%`
  const result = await ch.query({
    query: `
      SELECT cd_conta_contabil AS code, any(description) AS descricao
      FROM ${ACCOUNT_LOOKUP_TABLE}
      WHERE cd_conta_contabil IS NOT NULL
        ${query ? 'AND cd_conta_contabil LIKE {like:String}' : ''}
      GROUP BY cd_conta_contabil
      ORDER BY cd_conta_contabil
      LIMIT 200
    `,
    format: 'JSONEachRow',
    query_params: query ? { like } : {},
  })
  return await result.json()
}

async function searchOperators(query = '', limit = 30) {
  const like = `%${query}%`
  const result = await ch.query({
    query: `
      SELECT DISTINCT nome_operadora AS nome
      FROM ${DEFAULT_DATASET_VIEW}
      WHERE nome_operadora != '' ${query ? 'AND lower(nome_operadora) LIKE lower({like:String})' : ''}
      ORDER BY nome_operadora
      LIMIT {limit:Int32}
    `,
    format: 'JSONEachRow',
    query_params: query ? { like, limit } : { like: '', limit },
  })
  return await result.json()
}

function buildWhereClauseFromFilters(filters = {}) {
  const clauses = []
  if (filters.modalidades?.length) {
    const vals = filters.modalidades.map((v) => `'${sanitizeSql(v)}'`).join(',')
    clauses.push(`modalidade IN (${vals})`)
  }
  if (filters.portes?.length) {
    const vals = filters.portes.map((v) => `'${sanitizeSql(v)}'`).join(',')
    clauses.push(`porte IN (${vals})`)
  }
  if (filters.anos?.length) {
    clauses.push(`ano IN (${filters.anos.map(Number).join(',')})`)
  }
  if (filters.trimestres?.length) {
    clauses.push(`trimestre IN (${filters.trimestres.map(Number).join(',')})`)
  }
  if (filters.uniodonto === true) clauses.push('COALESCE(uniodonto, 0) = 1')
  else if (filters.uniodonto === false) clauses.push('COALESCE(uniodonto, 0) = 0')

  if (filters.ativa === true) clauses.push('COALESCE(ativa, 0) = 1')
  else if (filters.ativa === false) clauses.push('COALESCE(ativa, 0) = 0')

  if (filters.regAns?.length) {
    clauses.push(`reg_ans IN (${filters.regAns.map(Number).join(',')})`)
  }
  return { clause: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '' }
}

function parseJsonField(value, fallback) {
  if (value === null || value === undefined) return fallback
  if (typeof value === 'object') return value
  try {
    return JSON.parse(value)
  } catch {
    return fallback
  }
}

const tokensContainAccount = (tokens = []) => {
  if (!Array.isArray(tokens)) return false
  return tokens.some((token) => {
    if (!token || typeof token !== 'object') return false
    if (token.type === 'account') return true
    if (Array.isArray(token.args)) {
      return token.args.some((arg) => tokensContainAccount(arg))
    }
    return false
  })
}

function resolveDatasetViewForTokens(datasetView, tokens) {
  if (tokensContainAccount(tokens)) {
    return DEMONSTRACOES_VIEW
  }
  return datasetView || DEFAULT_DATASET_VIEW
}

async function mapIndicatorRowToCatalog(row, { includeSql = true, columnPrefix = '' } = {}) {
  const formulaTokens = parseJsonField(row.formula_tokens, [])
  const serieConfig = parseJsonField(row.serie_config, {})
  const datasetView = resolveDatasetViewForTokens(row.dataset_view, formulaTokens)
  let sql = null
  if (includeSql) {
    try {
      const columns = await getViewColumns(datasetView)
      sql = buildExpressionFromTokens(formulaTokens, columns, {
        allowAccountTokens: datasetView.includes(DEMONSTRACOES_VIEW),
        accountValueColumn: serieConfig?.accountValueColumn ?? 'vl_saldo_final',
        columnPrefix,
      })
    } catch (err) {
      console.warn('[catalog] Falha ao gerar SQL para indicador', row.slug || row.id, err.message)
    }
  }
  return {
    id: row.slug || row.nome || String(row.id),
    dbId: row.id,
    slug: row.slug,
    code: row.code,
    nome: row.nome,
    descricao: row.descricao,
    datasetView,
    formatoValor: row.formato_valor,
    trend: row.trend,
    showInCatalog: row.show_in_catalog !== false,
    showInCards: !!row.show_in_cards,
    systemBase: !!row.system_base,
    published: !!row.published,
    formulaTokens,
    formulaDisplay: row.formula_display,
    filtrosDefault: parseJsonField(row.filtros_default, {}),
    serieConfig,
    sql,
  }
}

function mergeFilters(baseFilters = {}, overrideFilters = {}) {
  return {
    modalidades: overrideFilters.modalidades ?? baseFilters.modalidades,
    portes: overrideFilters.portes ?? baseFilters.portes,
    anos: overrideFilters.anos ?? baseFilters.anos,
    trimestres: overrideFilters.trimestres ?? baseFilters.trimestres,
    uniodonto:
      overrideFilters.uniodonto === undefined ? baseFilters.uniodonto : overrideFilters.uniodonto,
    ativa: overrideFilters.ativa === undefined ? baseFilters.ativa : overrideFilters.ativa,
    regAns: overrideFilters.regAns ?? baseFilters.regAns,
  }
}

async function executeIndicatorQuery({
  formulaTokens,
  datasetView = DEFAULT_DATASET_VIEW,
  filtrosDefault = {},
  runtimeFilters = {},
  accountValueColumn = 'vl_saldo_final',
}) {
  const resolvedView = resolveDatasetViewForTokens(datasetView, formulaTokens)
  const mergedFilters = mergeFilters(filtrosDefault, runtimeFilters)
  const columns = await getViewColumns(resolvedView)
  const allowAccountTokens = resolvedView.includes(DEMONSTRACOES_VIEW)
  const expression = buildExpressionFromTokens(formulaTokens, columns, {
    allowAccountTokens,
    accountValueColumn,
    columnPrefix: 'base.',
  })
  const { clause } = buildWhereClauseFromFilters(mergedFilters)
  const { schema, table } = parseDatasetView(resolvedView)
  const qualifiedView = ch ? `${table}` : `${quoteIdentifier(schema)}.${quoteIdentifier(table)}`
  const isDemoView = resolvedView.includes(DEMONSTRACOES_VIEW)

  if (ch) {
    const where = clause
    const params = {}
    const query = isDemoView
      ? `
        SELECT
          (ano * 10 + trimestre) AS periodo_id,
          concat(toString(ano),'T',toString(trimestre)) AS periodo,
          ano,
          trimestre,
          ${expression} AS valor
        FROM ${qualifiedView} base
        ${where}
        GROUP BY ano, trimestre
        ORDER BY periodo_id
      `
      : `
        WITH base AS (
          SELECT periodo_id, periodo, ano, trimestre, ${expression} AS valor
          FROM ${qualifiedView} base
          ${where}
        )
        SELECT periodo_id, periodo, ano, trimestre, avgIf(valor, valor IS NOT NULL) AS valor
        FROM base
        GROUP BY periodo_id, periodo, ano, trimestre
        ORDER BY periodo_id
      `
    const result = await ch.query({ query, format: 'JSONEachRow', query_params: params })
    const rows = await result.json()
    return { rows, expression }
  }
  throw new Error('ClickHouse não configurado')
}

app.get('/api/health', async (req, res) => {
  try {
    if (ch) {
      await ch.query({ query: 'SELECT 1', format: 'JSONEachRow' })
    }
    res.json({ status: 'ok', engine: 'clickhouse' })
  } catch (err) {
    console.error('[server] healthcheck failure', err)
    res.status(500).json({ status: 'error' })
  }
})

app.get('/api/indicadores.csv', async (req, res) => {
  try {
    const result = await ch.query({ query: exportQuery, format: 'CSVWithNames' })
    const csv = await result.text()
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.send(csv)
  } catch (err) {
    console.error('[server] falha ao gerar CSV', err)
    res.status(500).json({ error: 'Falha ao gerar CSV de indicadores.' })
  }
})

app.post('/api/query', async (req, res) => {
  const sql = req.body?.sql
  if (!sql || typeof sql !== 'string') {
    return res.status(400).json({ error: 'SQL inválido.' })
  }
  const trimmed = sql.trim()
  const sanitized = trimmed.replace(/;+\s*$/g, '')
  if (!/^(with|select)/i.test(trimmed)) {
    return res.status(400).json({ error: 'Apenas consultas SELECT/WITH são permitidas.' })
  }
  if (sanitized.includes(';')) {
    return res.status(400).json({ error: 'Somente uma instrução por requisição é permitida.' })
  }
  try {
    const result = await ch.query({ query: sanitized, format: 'JSONEachRow' })
    const rows = await result.json()
    res.json({ rows })
  } catch (err) {
    console.error('[server] erro ao executar consulta', err)
    console.error('[server] SQL com falha:', sanitized)
    res.status(500).json({ error: 'Falha ao executar consulta' })
  }
})

app.post('/api/agent', async (req, res) => {
  const { question, context } = req.body ?? {}
  if (!question || typeof question !== 'string') {
    return res.status(400).json({ error: 'Pergunta obrigatória.' })
  }
  try {
    const result = await runAgent(question, context)
    res.json({ answer: result.output_text })
  } catch (err) {
    console.error('[server] erro ao executar agente', err)
    res.status(500).json({ error: 'Falha ao consultar agente OpenAI.' })
  }
})

app.get('/api/admin/columns', async (req, res) => {
  try {
    const viewName = req.query?.view ?? DEFAULT_DATASET_VIEW
    const columns = await getViewColumns(viewName)
    res.json({ view: viewName, columns })
  } catch (err) {
    console.error('[server] erro ao listar colunas', err)
    res.status(500).json({ error: 'Falha ao listar colunas da view.' })
  }
})

app.get('/api/admin/accounts', async (req, res) => {
  try {
    const q = String(req.query?.q ?? '').trim()
    const rows = await searchAccounts(q)
    res.json({ rows })
  } catch (err) {
    console.error('[server] erro ao listar contas contábeis', err)
    res.status(500).json({ error: 'Falha ao listar contas contábeis.' })
  }
})

app.get('/api/admin/operators', async (req, res) => {
  try {
    const q = String(req.query?.q ?? '').trim()
    const rows = await searchOperators(q, 50)
    res.json({ rows })
  } catch (err) {
    console.error('[server] erro ao listar operadoras', err)
    res.status(500).json({ error: 'Falha ao listar operadoras.' })
  }
})

app.get('/api/indicators/catalog', async (req, res) => {
  try {
    const onlyPublished = String(req.query?.published ?? '') === '1'
    const includeSql = String(req.query?.sql ?? '1') !== '0'
    const rows = await chQueryRows(
      `
      SELECT *
      FROM indicadores_custom
      ${onlyPublished ? 'WHERE published = 1' : ''}
      ORDER BY system_base DESC, updated_at DESC
      `,
    )
    const entries = await Promise.all(rows.map((row) => mapIndicatorRowToCatalog(row, { includeSql, columnPrefix: '' })))
    res.json({ rows: entries })
  } catch (err) {
    console.error('[server] erro ao gerar catálogo de indicadores', err)
    res.status(500).json({ error: 'Falha ao listar catálogo de indicadores.' })
  }
})

app.get('/api/custom-indicators', async (req, res) => {
  try {
    const onlyPublished = String(req.query?.published ?? '') === '1'
    const rows = await chQueryRows(
      `
      SELECT *
      FROM indicadores_custom
      ${onlyPublished ? 'WHERE published = 1' : ''}
      ORDER BY system_base DESC, updated_at DESC
      `,
    )
    res.json({ rows })
  } catch (err) {
    console.error('[server] erro ao listar indicadores custom', err)
    res.status(500).json({ error: 'Falha ao listar indicadores customizados.' })
  }
})

app.get('/api/custom-indicators/:id', async (req, res) => {
  try {
    const rows = await chQueryRows(
      'SELECT * FROM indicadores_custom WHERE id = {id:String} LIMIT 1',
      { id: req.params.id },
    )
    if (!rows.length) return res.status(404).json({ error: 'Indicador não encontrado.' })
    res.json(rows[0])
  } catch (err) {
    console.error('[server] erro ao buscar indicador custom', err)
    res.status(500).json({ error: 'Falha ao buscar indicador customizado.' })
  }
})

app.post('/api/custom-indicators', async (req, res) => {
  const {
    nome,
    descricao,
    datasetView = DEFAULT_DATASET_VIEW,
    formulaTokens = [],
    formulaDisplay,
    filtrosDefault = {},
    serieConfig = {},
    formatoValor = 'percentual',
    code = null,
    trend = null,
    showInCatalog = true,
    showInCards = false,
    systemBase = false,
    published = false,
    slug,
  } = req.body ?? {}

  if (!nome || !Array.isArray(formulaTokens) || !formulaTokens.length) {
    return res.status(400).json({ error: 'Nome e fórmula são obrigatórios.' })
  }

  const effectiveDatasetView = resolveDatasetViewForTokens(datasetView, formulaTokens)

  try {
    const columns = await getViewColumns(effectiveDatasetView)
    buildExpressionFromTokens(formulaTokens, columns) // valida
    const computedSlug = slug?.trim() || slugify(nome)
    const now = new Date().toISOString().replace('T', ' ').replace('Z', '')
    await chExec(
      `
      INSERT INTO indicadores_custom (
        slug, code, nome, descricao, dataset_view, formula_tokens, formula_display,
        filtros_default, serie_config, formato_valor, trend, show_in_catalog, show_in_cards, system_base, published, created_at, updated_at
      ) VALUES (
        {slug:String}, {code:String}, {nome:String}, {descricao:String}, {dataset_view:String},
        {formula_tokens:String}, {formula_display:String}, {filtros_default:String}, {serie_config:String},
        {formato_valor:String}, {trend:String}, {show_in_catalog:UInt8}, {show_in_cards:UInt8},
        {system_base:UInt8}, {published:UInt8}, {created_at:DateTime}, {updated_at:DateTime}
      )
      `,
      {
        slug: computedSlug || '',
        code: code ?? '',
        nome,
        descricao: descricao ?? '',
        dataset_view: effectiveDatasetView,
        formula_tokens: JSON.stringify(formulaTokens ?? []),
        formula_display: formulaDisplay ?? '',
        filtros_default: JSON.stringify(filtrosDefault ?? {}),
        serie_config: JSON.stringify(serieConfig ?? {}),
        formato_valor: formatoValor ?? 'percentual',
        trend: trend ?? '',
        show_in_catalog: showInCatalog !== false ? 1 : 0,
        show_in_cards: showInCards ? 1 : 0,
        system_base: systemBase ? 1 : 0,
        published: published ? 1 : 0,
        created_at: now,
        updated_at: now,
      },
    )
    res.status(201).json({
      slug: computedSlug || '',
      code: code ?? '',
      nome,
      descricao: descricao ?? '',
      dataset_view: effectiveDatasetView,
      formula_tokens: JSON.stringify(formulaTokens ?? []),
      formula_display: formulaDisplay ?? '',
      filtros_default: JSON.stringify(filtrosDefault ?? {}),
      serie_config: JSON.stringify(serieConfig ?? {}),
      formato_valor: formatoValor ?? 'percentual',
      trend: trend ?? '',
      show_in_catalog: showInCatalog !== false,
      show_in_cards: !!showInCards,
      system_base: !!systemBase,
      published: !!published,
    })
  } catch (err) {
    console.error('[server] erro ao criar indicador custom', err)
    res.status(500).json({ error: 'Falha ao criar indicador customizado.' })
  }
})

app.put('/api/custom-indicators/:id', async (req, res) => {
  const {
    nome,
    descricao,
    datasetView,
    formulaTokens,
    formulaDisplay,
    filtrosDefault,
    serieConfig,
    formatoValor,
    slug,
    published,
    code,
    trend,
    showInCatalog,
    showInCards,
    systemBase,
  } = req.body ?? {}

  try {
    const existing = await chQueryRows(
      'SELECT * FROM indicadores_custom WHERE id = {id:String} LIMIT 1',
      { id: req.params.id },
    )
    if (!existing.length) return res.status(404).json({ error: 'Indicador não encontrado.' })
    const current = existing[0]

    const tokensForValidation = Array.isArray(formulaTokens) && formulaTokens.length ? formulaTokens : current.formula_tokens
    const viewName = resolveDatasetViewForTokens(datasetView ?? current.dataset_view, tokensForValidation)
    if (Array.isArray(formulaTokens) && formulaTokens.length) {
      const columns = await getViewColumns(viewName)
      buildExpressionFromTokens(formulaTokens, columns) // valida
    }
    const newSlug = slug !== undefined ? slug : current.slug
    await chExec('ALTER TABLE indicadores_custom DELETE WHERE id = {id:String}', { id: req.params.id })
    const now = new Date().toISOString().replace('T', ' ').replace('Z', '')
    await chExec(
      `
      INSERT INTO indicadores_custom (
        id, slug, code, nome, descricao, dataset_view, formula_tokens, formula_display,
        filtros_default, serie_config, formato_valor, trend, show_in_catalog, show_in_cards, system_base, published, created_at, updated_at
      ) VALUES (
        {id:String}, {slug:String}, {code:String}, {nome:String}, {descricao:String}, {dataset_view:String},
        {formula_tokens:String}, {formula_display:String}, {filtros_default:String}, {serie_config:String},
        {formato_valor:String}, {trend:String}, {show_in_catalog:UInt8}, {show_in_cards:UInt8},
        {system_base:UInt8}, {published:UInt8}, {created_at:DateTime}, {updated_at:DateTime}
      )
      `,
      {
        id: req.params.id,
        slug: newSlug || '',
        code: code ?? current.code ?? '',
        nome: nome ?? current.nome,
        descricao: descricao ?? current.descricao ?? '',
        dataset_view: viewName,
        formula_tokens: JSON.stringify(formulaTokens ?? current.formula_tokens ?? []),
        formula_display: formulaDisplay ?? current.formula_display ?? '',
        filtros_default: JSON.stringify(filtrosDefault ?? current.filtros_default ?? {}),
        serie_config: JSON.stringify(serieConfig ?? current.serie_config ?? {}),
        formato_valor: formatoValor ?? current.formato_valor ?? 'percentual',
        trend: trend ?? current.trend ?? '',
        show_in_catalog: showInCatalog === undefined ? current.show_in_catalog ?? 1 : showInCatalog ? 1 : 0,
        show_in_cards: showInCards === undefined ? current.show_in_cards ?? 0 : showInCards ? 1 : 0,
        system_base: systemBase === undefined ? current.system_base ?? 0 : systemBase ? 1 : 0,
        published: typeof published === 'boolean' ? (published ? 1 : 0) : current.published ?? 0,
        created_at: current.created_at ?? now,
        updated_at: now,
      },
    )
    res.json({ success: true })
  } catch (err) {
    console.error('[server] erro ao atualizar indicador custom', err)
    res.status(500).json({ error: 'Falha ao atualizar indicador customizado.' })
  }
})

app.delete('/api/custom-indicators/:id', async (req, res) => {
  try {
    await chExec('ALTER TABLE indicadores_custom DELETE WHERE id = {id:String}', { id: req.params.id })
    res.json({ success: true })
  } catch (err) {
    console.error('[server] erro ao remover indicador custom', err)
    res.status(500).json({ error: 'Falha ao remover indicador customizado.' })
  }
})

app.post('/api/custom-indicators/:id/publish', async (req, res) => {
  try {
    const { published = true } = req.body ?? {}
    await chExec(
      'ALTER TABLE indicadores_custom UPDATE published = {pub:UInt8}, updated_at = now() WHERE id = {id:String}',
      { pub: published ? 1 : 0, id: req.params.id },
    )
    res.json({ success: true })
  } catch (err) {
    console.error('[server] erro ao publicar indicador custom', err)
    res.status(500).json({ error: 'Falha ao publicar indicador customizado.' })
  }
})

app.get('/api/custom-charts', async (req, res) => {
  try {
    const onlyPublished = String(req.query?.published ?? '') === '1'
    const rows = await chQueryRows(
      `
      SELECT *
      FROM charts_custom
      ${onlyPublished ? 'WHERE published = 1' : ''}
      ORDER BY layout_order ASC, updated_at DESC
      `,
    )
    res.json({ rows })
  } catch (err) {
    console.error('[server] erro ao listar charts custom', err)
    res.status(500).json({ error: 'Falha ao listar gráficos customizados.' })
  }
})

app.get('/api/custom-charts/:id', async (req, res) => {
  try {
    const rows = await chQueryRows('SELECT * FROM charts_custom WHERE id = {id:String} LIMIT 1', {
      id: req.params.id,
    })
    if (!rows.length) return res.status(404).json({ error: 'Gráfico não encontrado.' })
    res.json(rows[0])
  } catch (err) {
    console.error('[server] erro ao buscar chart custom', err)
    res.status(500).json({ error: 'Falha ao buscar gráfico customizado.' })
  }
})

app.post('/api/custom-charts', async (req, res) => {
  const {
    titulo,
    subtitulo,
    tipo = 'line',
    col_span = 1,
    layout_order = 0,
    series = [],
    filtros = {},
    slug,
    published = false,
  } = req.body ?? {}

  if (!titulo || !Array.isArray(series) || !series.length) {
    return res.status(400).json({ error: 'Título e pelo menos uma série são obrigatórios.' })
  }

  try {
    const now = new Date().toISOString().replace('T', ' ').replace('Z', '')
    await chExec(
      `
      INSERT INTO charts_custom (
        slug, titulo, subtitulo, tipo, col_span, layout_order, series, filtros, published, created_at, updated_at
      ) VALUES (
        {slug:String}, {titulo:String}, {subtitulo:String}, {tipo:String},
        {col_span:UInt8}, {layout_order:Int32}, {series:String}, {filtros:String},
        {published:UInt8}, {created_at:DateTime}, {updated_at:DateTime}
      )
      `,
      {
        slug: slug?.trim() || slugify(titulo),
        titulo,
        subtitulo: subtitulo ?? '',
        tipo,
        col_span,
        layout_order,
        series: JSON.stringify(series),
        filtros: JSON.stringify(filtros ?? {}),
        published: published ? 1 : 0,
        created_at: now,
        updated_at: now,
      },
    )
    res.status(201).json({ success: true })
  } catch (err) {
    console.error('[server] erro ao criar chart custom', err)
    res.status(500).json({ error: 'Falha ao criar gráfico customizado.' })
  }
})

app.put('/api/custom-charts/:id', async (req, res) => {
  const {
    titulo,
    subtitulo,
    tipo,
    col_span,
    layout_order,
    series,
    filtros,
    slug,
    published,
  } = req.body ?? {}
  try {
    const existing = await chQueryRows('SELECT * FROM charts_custom WHERE id = {id:String} LIMIT 1', {
      id: req.params.id,
    })
    if (!existing.length) return res.status(404).json({ error: 'Gráfico não encontrado.' })
    await chExec('ALTER TABLE charts_custom DELETE WHERE id = {id:String}', { id: req.params.id })
    const current = existing[0]
    const now = new Date().toISOString().replace('T', ' ').replace('Z', '')
    await chExec(
      `
      INSERT INTO charts_custom (
        id, slug, titulo, subtitulo, tipo, col_span, layout_order, series, filtros, published, created_at, updated_at
      ) VALUES (
        {id:String}, {slug:String}, {titulo:String}, {subtitulo:String}, {tipo:String},
        {col_span:UInt8}, {layout_order:Int32}, {series:String}, {filtros:String},
        {published:UInt8}, {created_at:DateTime}, {updated_at:DateTime}
      )
      `,
      {
        id: req.params.id,
        slug: slug?.trim() || current.slug,
        titulo: titulo ?? current.titulo,
        subtitulo: subtitulo ?? current.subtitulo ?? '',
        tipo: tipo ?? current.tipo,
        col_span: col_span ?? current.col_span ?? 1,
        layout_order: layout_order ?? current.layout_order ?? 0,
        series: series ? JSON.stringify(series) : current.series,
        filtros: filtros ? JSON.stringify(filtros) : current.filtros,
        published: typeof published === 'boolean' ? (published ? 1 : 0) : current.published ?? 0,
        created_at: current.created_at ?? now,
        updated_at: now,
      },
    )
    res.json({ success: true })
  } catch (err) {
    console.error('[server] erro ao atualizar chart custom', err)
    res.status(500).json({ error: 'Falha ao atualizar gráfico customizado.' })
  }
})

app.delete('/api/custom-charts/:id', async (req, res) => {
  try {
    await chExec('ALTER TABLE charts_custom DELETE WHERE id = {id:String}', { id: req.params.id })
    res.json({ success: true })
  } catch (err) {
    console.error('[server] erro ao remover chart custom', err)
    res.status(500).json({ error: 'Falha ao remover gráfico customizado.' })
  }
})

app.post('/api/custom-indicators/:id/run', async (req, res) => {
  try {
    const rows = await chQueryRows(
      'SELECT * FROM indicadores_custom WHERE id = {id:String} LIMIT 1',
      { id: req.params.id },
    )
    if (!rows.length) return res.status(404).json({ error: 'Indicador não encontrado.' })
    const indicator = rows[0]
    indicator.formula_tokens = parseJsonField(indicator.formula_tokens, [])
    indicator.serie_config = parseJsonField(indicator.serie_config, {})
    indicator.filtros_default = parseJsonField(indicator.filtros_default, {})
    const runtimeFilters = req.body?.filters ?? {}
    const accountValueColumn =
      req.body?.accountValueColumn ?? indicator.serie_config?.accountValueColumn ?? 'vl_saldo_final'
    const effectiveView = resolveDatasetViewForTokens(indicator.dataset_view, indicator.formula_tokens)
    const result = await executeIndicatorQuery({
      formulaTokens: indicator.formula_tokens,
      datasetView: effectiveView,
      filtrosDefault: indicator.filtros_default ?? {},
      runtimeFilters,
      accountValueColumn,
    })
    res.json(result)
  } catch (err) {
    console.error('[server] erro ao executar indicador custom', err)
    res.status(500).json({ error: 'Falha ao executar indicador customizado.' })
  }
})

app.post('/api/custom-indicators/preview', async (req, res) => {
  const {
    datasetView = DEFAULT_DATASET_VIEW,
    formulaTokens = [],
    filtrosDefault = {},
    filters = {},
    accountValueColumn = 'vl_saldo_final',
  } = req.body ?? {}
  try {
    const effectiveView = resolveDatasetViewForTokens(datasetView, formulaTokens)
    const result = await executeIndicatorQuery({
      formulaTokens,
      datasetView: effectiveView,
      filtrosDefault,
      runtimeFilters: filters,
      accountValueColumn,
    })
    res.json(result)
  } catch (err) {
    console.error('[server] erro no preview de indicador custom', err)
    res.status(400).json({ error: err.message ?? 'Falha ao pré-visualizar indicador.' })
  }
})

app.listen(PORT, () => {
  console.log(`[server] API disponível em http://localhost:${PORT}`)
})
