import { metricFormulas, metricSql } from './metricFormulas'
import {
  applyDerivedMonetaryValues,
  monetaryIndicatorColumnMap,
  monetaryIndicatorColumns,
  monetaryIndicatorPhysicalColumns,
} from './monetaryIndicators'
import {
  REGULATORY_INDICATORS,
  REGULATORY_PERCENTILE_KEYS,
  REGULATORY_PERCENTILES,
  getIndicatorSql,
  evaluateRegulatoryScore,
} from './regulatoryScore'

let runtimeCatalog = metricFormulas
let runtimeMetricSql = {}

export function setIndicatorCatalog(catalogItems = []) {
  const hasItems = Array.isArray(catalogItems) && catalogItems.length > 0
  runtimeCatalog = hasItems ? catalogItems : metricFormulas
  runtimeMetricSql = {}
  runtimeCatalog.forEach((item) => {
    if (item?.id && item?.sql) {
      runtimeMetricSql[item.id] = item.sql
    }
  })
}

function getCatalog() {
  return runtimeCatalog ?? metricFormulas
}

function getCardMetricDefinitions() {
  return getCatalog().filter((metric) => metric.showInCards)
}

function getSqlForMetric(metricId, fallbackId = 'sinistralidade_pct') {
  if (!metricId) return fallbackId ? getSqlForMetric(fallbackId, null) : null
  if (runtimeMetricSql[metricId]) return runtimeMetricSql[metricId]
  if (metricSql[metricId]) return metricSql[metricId]
  if (fallbackId) return getSqlForMetric(fallbackId, null)
  return null
}

setIndicatorCatalog(metricFormulas)

export const DETAIL_TABLE_FIELDS = [
  'nome_operadora',
  'modalidade',
  'porte',
  'reg_ans',
  'ano',
  'trimestre',
  'qt_beneficiarios',
  'sinistralidade_pct',
  'sinistralidade_acumulada_pct',
  'sinistralidade_trimestral_pct',
  'margem_lucro_pct',
  'despesas_adm_pct',
  'despesas_comerciais_pct',
  'despesas_operacionais_pct',
  'indice_resultado_financeiro_pct',
  'retorno_pl_pct',
  'liquidez_corrente',
  'capital_terceiros_sobre_pl',
  'pmcr',
  'pmpe',
  'resultado_financeiro',
  'resultado_liquido',
  'vr_receitas',
  'vr_despesas',
  'vr_receitas_patrimoniais',
  'vr_contraprestacoes',
  'vr_contraprestacoes_efetivas',
  'vr_corresponsabilidade_cedida',
  'vr_eventos_liquidos',
]

const RAW_VIEW = import.meta.env?.VITE_DATASET_VIEW ?? 'indicadores_curados'
const IS_CLICKHOUSE = import.meta.env?.VITE_IS_CLICKHOUSE === '1'
// Views materializadas de métricas em ClickHouse usam agregações na definição.
// Para evitar erro de agregação aninhada (sum(sumIf(...))) ao re-agrupar, forçamos o uso da view curada.
const DEFAULT_VIEW =
  IS_CLICKHOUSE && /^indicadores_metricas/i.test(RAW_VIEW) ? 'indicadores_curados' : RAW_VIEW
const VIEW_IDENTIFIER = (() => {
  const raw = DEFAULT_VIEW.replace(/"/g, '')
  if (raw.includes('.')) {
    const [schema, table] = raw.split('.')
    return {
      schema: schema && schema.trim().length ? schema.trim() : 'public',
      table: table && table.trim().length ? table.trim() : null,
    }
  }
  return {
    schema: 'public',
    table: raw.trim(),
  }
})()
let cachedViewColumns = null

const sanitizeList = (values = []) => values.filter((value) => value !== null && value !== undefined && value !== '')
const sanitizeSql = (value) => (value ? value.replaceAll("'", "''") : value)
const quoteIdentifier = (value) => `"${String(value).replace(/"/g, '""')}"`

function buildRegulatoryIndicatorProjection({ aggregate = false } = {}) {
  return REGULATORY_INDICATORS.map((indicator) => {
    const expression = getIndicatorSql(indicator.id)
    if (!expression) {
      throw new Error(`Sem expressão SQL para indicador ${indicator.id}`)
    }
    const trimmed = expression.trim()
    const expr = IS_CLICKHOUSE ? `toFloat64(${trimmed})` : trimmed
    if (aggregate) {
      const agg = IS_CLICKHOUSE ? `avg(${expr})` : `AVG(${expr})`
      return `${agg} AS ${indicator.id}`
    }
    return `${expr} AS ${indicator.id}`
  })
}

function buildRegulatoryPercentileFragments(baseAlias = 'peer_base') {
  const fragments = []
  REGULATORY_INDICATORS.forEach((indicator) => {
    const column = `${baseAlias}.${indicator.id}`
    REGULATORY_PERCENTILE_KEYS.forEach((key) => {
      const percentileValue = REGULATORY_PERCENTILES[key]
      const colExpr = IS_CLICKHOUSE ? `toFloat64(${column})` : column
      fragments.push(
        IS_CLICKHOUSE
          ? `quantileTDigest(${percentileValue})(${colExpr}) AS ${indicator.id}_${key}`
          : `percentile_cont(${percentileValue}) WITHIN GROUP (ORDER BY ${colExpr}) FILTER (WHERE ${colExpr} IS NOT NULL) AS ${indicator.id}_${key}`,
      )
    })
  })
  return fragments
}

const sumExpression = (column) => (IS_CLICKHOUSE ? `sum(${column})` : `SUM(COALESCE(${column}, 0))`)

function buildWhereClause(filters = {}) {
  const clauses = []
  if (filters.modalidades?.length) {
    const values = filters.modalidades.map((value) => `'${sanitizeSql(value)}'`)
    clauses.push(`modalidade IN (${values.join(',')})`)
  }
  if (filters.portes?.length) {
    const values = filters.portes.map((value) => `'${sanitizeSql(value)}'`)
    clauses.push(`porte IN (${values.join(',')})`)
  }
  if (filters.anos?.length) {
    clauses.push(`ano IN (${filters.anos.join(',')})`)
  }
  if (filters.trimestres?.length) {
    clauses.push(`trimestre IN (${filters.trimestres.join(',')})`)
  }
  if (filters.ativa === true) clauses.push('ativa IS TRUE')
  else if (filters.ativa === false) clauses.push('ativa IS FALSE')

  if (filters.uniodonto === true) clauses.push('COALESCE(uniodonto, FALSE) IS TRUE')
  else if (filters.uniodonto === false) clauses.push('COALESCE(uniodonto, FALSE) IS FALSE')

  if (filters.regAns?.length) clauses.push(`reg_ans IN (${filters.regAns.join(',')})`)

  if (filters.search) {
    const v = sanitizeSql(filters.search).toLowerCase()
    clauses.push(`lower(nome_operadora) LIKE '%${v}%'`)
  }
  if (filters.operatorName) {
    clauses.push(`nome_operadora = '${sanitizeSql(filters.operatorName)}'`)
  }

  return clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
}

function buildFilterClauses(filters = {}, { latestOnlyDefault = true } = {}) {
  const latestFilterApplies = latestOnlyDefault && sanitizeList(filters.trimestres).length === 0
  let whereClause = buildWhereClause(filters)
  if (latestFilterApplies) {
    whereClause = whereClause ? `${whereClause} AND trimestre_rank = 1` : 'WHERE trimestre_rank = 1'
  }

  return {
    whereClause,
  }
}

function getWhereExpression(filters = {}) {
  const clauses = []
  if (filters.modalidades?.length) {
    clauses.push(`modalidade IN (${filters.modalidades.map((value) => `'${sanitizeSql(value)}'`).join(',')})`)
  }
  if (filters.portes?.length) {
    clauses.push(`porte IN (${filters.portes.map((value) => `'${sanitizeSql(value)}'`).join(',')})`)
  }
  if (filters.uniodonto !== undefined) {
    clauses.push(`COALESCE(uniodonto, FALSE) IS ${filters.uniodonto ? 'TRUE' : 'FALSE'}`)
  }
  if (filters.ativa !== undefined) {
    clauses.push(`ativa IS ${filters.ativa ? 'TRUE' : 'FALSE'}`)
  }
  return clauses.join(' AND ')
}

function resolveMonetaryColumnSource(column, availableColumns = []) {
  const candidates = monetaryIndicatorColumnMap[column] ?? [column]
  return candidates.find((candidate) => availableColumns.includes(candidate))
}

function buildMonetaryAggregateFragments(availableColumns = []) {
  const fragments = []
  const resolvedColumns = []
  monetaryIndicatorPhysicalColumns.forEach((column) => {
    const source = resolveMonetaryColumnSource(column, availableColumns)
    if (!source) return
    const expression = `COALESCE(base.${quoteIdentifier(source)}, 0)`
    fragments.push(`SUM(${expression}) AS ${quoteIdentifier(column)}`)
    resolvedColumns.push(column)
  })
  return { fragments, columns: resolvedColumns }
}

function buildMonetarySelectList(alias, columns = [], prefix = '') {
  if (!columns.length) return ''
  return columns
    .map((column) => `${alias}.${quoteIdentifier(column)} AS ${quoteIdentifier(`${prefix}${column}`)}`)
    .join(',\n      ')
}

const computeDeltaPercent = (current, previous) => {
  if (current === null || current === undefined) return null
  if (previous === null || previous === undefined || previous === 0) return null
  const delta = ((current - previous) / Math.abs(previous)) * 100
  return Number.isFinite(delta) ? delta : null
}

async function runQuery(sql) {
  const response = await fetch('/api/query', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ sql }),
  })
  if (!response.ok) {
    const message = (await response.json().catch(() => ({}))).error ?? `Falha ao executar consulta: ${response.status}`
    throw new Error(message)
  }
  const payload = await response.json()
  return payload.rows ?? []
}

export async function fetchIndicatorCatalog({ publishedOnly = true, includeSql = true } = {}) {
  const params = []
  if (publishedOnly) params.push('published=1')
  if (!includeSql) params.push('sql=0')
  const query = params.length ? `?${params.join('&')}` : ''
  const response = await fetch(`/api/indicators/catalog${query}`)
  if (!response.ok) {
    throw new Error('Falha ao carregar catálogo de indicadores.')
  }
  const payload = await response.json()
  return payload.rows ?? []
}

async function getViewColumns() {
  if (cachedViewColumns) {
    return cachedViewColumns
  }
  const sampleRows = await runQuery(`SELECT * FROM ${DEFAULT_VIEW} LIMIT 1`)
  if (sampleRows[0]) {
    cachedViewColumns = Object.keys(sampleRows[0])
    return cachedViewColumns
  }
  const schema = sanitizeSql(VIEW_IDENTIFIER.schema ?? 'public')
  const table = sanitizeSql(VIEW_IDENTIFIER.table ?? DEFAULT_VIEW)
  const rows = await runQuery(`
    SELECT column_name
    FROM information_schema.columns
    WHERE lower(table_schema) = lower('${schema}') AND lower(table_name) = lower('${table}')
    ORDER BY ordinal_position
  `)
  cachedViewColumns = rows.map((row) => row.column_name)
  return cachedViewColumns
}

export async function loadDataset(options = {}) {
  if (options.csvText || options.parquetBuffer) {
    throw new Error('Upload manual de dataset não é suportado quando conectado ao PostgreSQL.')
  }
  await runQuery(`SELECT 1 FROM ${DEFAULT_VIEW} LIMIT 1`)
  return {
    source: 'postgres',
    filename: 'postgresql',
    updatedAt: new Date().toISOString(),
  }
}

export async function persistDatasetFile() {
  throw new Error('Persistência de dataset no servidor não é suportada no modo PostgreSQL.')
}

export async function fetchAvailablePeriods() {
  const rows = await runQuery(`
    SELECT DISTINCT ano, trimestre, CONCAT(ano, 'T', trimestre) AS periodo
    FROM ${DEFAULT_VIEW}
    WHERE ano IS NOT NULL AND trimestre IS NOT NULL
    ORDER BY ano DESC, trimestre DESC
  `)
  return rows.map((row) => ({
    ano: row.ano,
    trimestre: row.trimestre,
    periodo: row.periodo ?? `${row.ano}T${row.trimestre}`,
  }))
}

export async function fetchOperatorOptions({ anos = [], trimestres = [] } = {}) {
  const clauses = []
  if (anos.length) clauses.push(`ano IN (${anos.join(',')})`)
  if (trimestres.length) clauses.push(`trimestre IN (${trimestres.join(',')})`)
  const whereClause = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
  const rows = await runQuery(`
    SELECT DISTINCT nome_operadora
    FROM ${DEFAULT_VIEW}
    ${whereClause}
    ORDER BY nome_operadora
  `)
  return rows.map((row) => row.nome_operadora)
}

export async function fetchOperatorPeriods(operatorName) {
  if (!operatorName) return []
  const rows = await runQuery(`
    SELECT DISTINCT ano, trimestre
    FROM ${DEFAULT_VIEW}
    WHERE nome_operadora = '${sanitizeSql(operatorName)}'
    ORDER BY ano, trimestre
  `)
  return rows
}

function buildCardMetricSelectSql() {
  const definitions = getCardMetricDefinitions()
  const fragments = definitions
    .map((metric) => {
      const sql = getSqlForMetric(metric.id)
      if (!sql) return null
      return `AVG(${sql.trim()}) AS ${metric.id}`
    })
    .filter(Boolean)
  return fragments.join(',\n        ')
}

function buildCardMetricColumnsSql() {
  const definitions = getCardMetricDefinitions()
  const fragments = definitions
    .map((metric) => {
      const sql = getSqlForMetric(metric.id)
      if (!sql) return null
      return `${sql.trim()} AS ${metric.id}`
    })
    .filter(Boolean)
  return fragments.join(',\n        ')
}

async function summarizePeriod(filters) {
  const { whereClause } = buildFilterClauses(filters)
  const cardMetricSelectSql = buildCardMetricSelectSql()
  const cardMetricColumnsSql = buildCardMetricColumnsSql()
  const cardMetricsProjection = cardMetricColumnsSql ? `,\n        ${cardMetricColumnsSql}` : ''
  const cardMetricsAggregate = (() => {
    const definitions = getCardMetricDefinitions()
    const fragments = definitions
      .map((metric) => {
        if (!metric.id) return null
        return `AVG(${metric.id}) AS ${metric.id}`
      })
      .filter(Boolean)
    return fragments.length ? `${fragments.join(',\n      ')},` : ''
  })()
  const query = `
    WITH prepared AS (
      SELECT
        *
        ${cardMetricsProjection}
      FROM ${DEFAULT_VIEW}
      ${whereClause}
    )
    SELECT
      periodo_id,
      periodo,
      COUNT(DISTINCT nome_operadora) AS operadoras,
      ${sumExpression('qt_beneficiarios')} AS beneficiarios,
      ${cardMetricsAggregate}
      ${sumExpression('vr_receitas')} AS vr_receitas,
      ${sumExpression('vr_despesas')} AS vr_despesas,
      ${sumExpression('vr_contraprestacoes')} AS vr_contraprestacoes,
      ${sumExpression('vr_contraprestacoes_efetivas')} AS vr_contraprestacoes_efetivas,
      ${sumExpression('vr_contraprestacoes_pre')} AS vr_contraprestacoes_pre,
      ${sumExpression('vr_corresponsabilidade_cedida')} AS vr_corresponsabilidade_cedida,
      ${sumExpression('vr_creditos_operacoes_saude')} AS vr_creditos_operacoes_saude,
      ${sumExpression('vr_eventos_liquidos')} AS vr_eventos_liquidos,
      ${sumExpression('vr_eventos_a_liquidar')} AS vr_eventos_a_liquidar,
      ${sumExpression('vr_desp_comerciais')} AS vr_desp_comerciais,
      ${sumExpression('vr_desp_comerciais_promocoes')} AS vr_desp_comerciais_promocoes,
      ${sumExpression('vr_desp_administrativas')} AS vr_desp_administrativas,
      ${sumExpression('vr_outras_desp_oper')} AS vr_outras_desp_oper,
      ${sumExpression('vr_desp_tributos')} AS vr_desp_tributos,
      ${sumExpression('vr_receitas_fin')} AS vr_receitas_fin,
      ${sumExpression('vr_despesas_fin')} AS vr_despesas_fin,
      ${sumExpression('resultado_financeiro')} AS resultado_financeiro,
      ${sumExpression('vr_receitas_patrimoniais')} AS vr_receitas_patrimoniais,
      ${sumExpression('vr_outras_receitas_operacionais')} AS vr_outras_receitas_operacionais,
      ${sumExpression('vr_ativo_circulante')} AS vr_ativo_circulante,
      ${sumExpression('vr_ativo_permanente')} AS vr_ativo_permanente,
      ${sumExpression('vr_passivo_circulante')} AS vr_passivo_circulante,
      ${sumExpression('vr_passivo_nao_circulante')} AS vr_passivo_nao_circulante,
      ${sumExpression('vr_patrimonio_liquido')} AS vr_patrimonio_liquido,
      ${sumExpression('vr_ativos_garantidores')} AS vr_ativos_garantidores,
      ${sumExpression('vr_provisoes_tecnicas')} AS vr_provisoes_tecnicas,
      ${sumExpression('vr_pl_ajustado')} AS vr_pl_ajustado,
      ${sumExpression('vr_margem_solvencia_exigida')} AS vr_margem_solvencia_exigida,
      ${sumExpression('vr_conta_61')} AS vr_conta_61,
      ${sumExpression('resultado_liquido_calculado')} AS resultado_liquido_calculado,
      ${sumExpression('resultado_liquido_final_ans')} AS resultado_liquido_final_ans,
      ${sumExpression('resultado_liquido_informado')} AS resultado_liquido_informado,
      ${sumExpression('resultado_liquido')} AS resultado_liquido
    FROM prepared
    GROUP BY periodo_id, periodo
    ORDER BY periodo_id DESC
    LIMIT 1
  `
  const rows = await runQuery(query)
  return rows[0] ?? null
}

export async function fetchKpiSummary(filters) {
  const current = await summarizePeriod(filters)
  if (!current) return null
  const periodId = current.periodo_id
  let previous = null
  if (periodId && periodId >= 10) {
    const previousFilters = {
      ...filters,
      anos: [Math.floor((periodId - 10) / 10)],
      trimestres: [Number(String(periodId - 10).slice(-1))],
    }
    previous = await summarizePeriod(previousFilters)
  }
  return { ...current, previousPeriod: previous }
}

function extractMonetaryValues(row) {
  const baseValues = {}
  monetaryIndicatorPhysicalColumns.forEach((column) => {
    baseValues[column] = row?.[column] === null || row?.[column] === undefined ? null : Number(row[column])
  })
  applyDerivedMonetaryValues(baseValues)
  const resolved = {}
  monetaryIndicatorColumns.forEach((column) => {
    resolved[column] = baseValues[column] ?? null
  })
  return resolved
}

async function queryMonetarySnapshot(filters, availableColumns, options = {}) {
  const { whereClause } = buildFilterClauses(filters, options)
  const { fragments: aggregateFragments, columns: aggregatedColumns } = buildMonetaryAggregateFragments(availableColumns)
  const selectList = buildMonetarySelectList('latest', aggregatedColumns)
  if (!aggregateFragments.length) {
    return null
  }
  const query = `
    WITH base AS (
      SELECT *
      FROM ${DEFAULT_VIEW}
      ${whereClause}
    ), aggregated AS (
      SELECT
        periodo_id,
        periodo,
        ano,
        trimestre,
        ${aggregateFragments.join(',\n        ')}
      FROM base
      GROUP BY periodo_id, periodo, ano, trimestre
    ), latest AS (
      SELECT *
      FROM aggregated
      ORDER BY periodo_id DESC NULLS LAST, ano DESC, trimestre DESC
      LIMIT 1
    )
    SELECT
      latest.periodo_id,
      latest.periodo,
      latest.ano,
      latest.trimestre
      ${selectList ? `,\n      ${selectList}` : ''}
    FROM latest
  `
  const rows = await runQuery(query)
  return rows[0] ?? null
}

export async function fetchMonetarySummary(filters = {}) {
  const availableColumns = await getViewColumns()
  const currentRow = await queryMonetarySnapshot(filters, availableColumns)
  if (!currentRow) return null
  const currentValues = extractMonetaryValues(currentRow)
  let previousRow = null
  if (typeof currentRow.ano === 'number' && typeof currentRow.trimestre === 'number' && currentRow.ano > 0) {
    const previousFilters = {
      ...filters,
      anos: [currentRow.ano - 1],
      trimestres: [currentRow.trimestre],
    }
    previousRow = await queryMonetarySnapshot(previousFilters, availableColumns, { latestOnlyDefault: false })
  }
  const previousComputedValues = previousRow ? extractMonetaryValues(previousRow) : null
  const values = {}
  const previousValues = {}
  const deltas = {}
  monetaryIndicatorColumns.forEach((column) => {
    values[column] = currentValues[column] ?? null
    previousValues[column] = previousComputedValues?.[column] ?? null
    deltas[column] = computeDeltaPercent(values[column], previousValues[column])
  })
  return {
    period: currentRow.periodo
      ? {
          label: currentRow.periodo,
          ano: currentRow.ano,
          trimestre: currentRow.trimestre,
          periodo_id: currentRow.periodo_id ?? null,
        }
      : null,
    previousPeriod:
      previousRow && previousRow.periodo
        ? {
            label: previousRow.periodo,
            ano: previousRow.ano,
            trimestre: previousRow.trimestre,
          }
        : null,
    values,
    previousValues,
    deltas,
  }
}

export async function fetchRegulatoryReport(operatorFilters = {}, peerFilters = {}) {
  if (!operatorFilters?.operatorName) return null
  const indicatorProjection = buildRegulatoryIndicatorProjection().join(',\n        ')
  const percentileFragments = buildRegulatoryPercentileFragments()
  const { whereClause: operatorWhereClause } = buildFilterClauses(operatorFilters, { latestOnlyDefault: false })
  if (!operatorWhereClause) {
    return null
  }
  const { whereClause: peerWhereClause } = buildFilterClauses(peerFilters, { latestOnlyDefault: false })
  const peerWhere = peerWhereClause ?? ''
  if (IS_CLICKHOUSE) {
    const operatorQuery = `
      SELECT
        nome_operadora,
        reg_ans,
        ano,
        trimestre,
        periodo
        ${indicatorProjection ? `,\n        ${indicatorProjection}` : ''}
      FROM ${DEFAULT_VIEW}
      ${operatorWhereClause}
      ORDER BY ano DESC, trimestre DESC
      LIMIT 1
    `
    const operatorRows = await runQuery(operatorQuery)
    const operator = operatorRows[0] ?? null
    if (!operator) return null
    const peers = await fetchRegulatoryPeerStats(peerFilters)
    return { operator, peers }
  }
  const query = `
    WITH operator_row AS (
      SELECT
        nome_operadora,
        reg_ans,
        ano,
        trimestre,
        periodo
        ${indicatorProjection ? `,\n        ${indicatorProjection}` : ''}
      FROM ${DEFAULT_VIEW}
      ${operatorWhereClause}
      ORDER BY ano DESC, trimestre DESC
      LIMIT 1
    ), peer_base AS (
      SELECT
        ${indicatorProjection}
      FROM ${DEFAULT_VIEW}
      ${peerWhere}
    ), peer_stats AS (
      SELECT
        COUNT(*) AS peer_total
        ${percentileFragments.length ? `,\n        ${percentileFragments.join(',\n        ')}` : ''}
      FROM peer_base
    )
    SELECT
      row_to_json(operator_row) AS operator,
      row_to_json(peer_stats) AS peers
    FROM operator_row
    CROSS JOIN peer_stats
  `
  const rows = await runQuery(query)
  const payload = rows[0]
  if (!payload?.operator) {
    return null
  }
  return {
    operator: payload.operator,
    peers: payload.peers,
  }
}

export async function fetchRegulatoryScoreForFilters(baseFilters = {}, peerFilters = {}) {
  const indicatorProjection = buildRegulatoryIndicatorProjection().join(',\n        ')
  const aggregateProjection = buildRegulatoryIndicatorProjection({ aggregate: true }).join(',\n        ')
  const percentileFragments = buildRegulatoryPercentileFragments()
  const { whereClause: baseWhereClause } = buildFilterClauses(baseFilters, { latestOnlyDefault: false })
  const { whereClause: peerWhereClause } = buildFilterClauses(peerFilters, { latestOnlyDefault: false })
  if (IS_CLICKHOUSE) {
    const operatorRows = await runQuery(
      `
      SELECT
        ${aggregateProjection}
      FROM ${DEFAULT_VIEW}
      ${baseWhereClause ?? ''}
      `,
    )
    const operator = operatorRows[0]
      ? {
          nome_operadora: 'Média dos filtros',
          reg_ans: null,
          ano: null,
          trimestre: null,
          periodo: null,
          ...operatorRows[0],
        }
      : null
    if (!operator) {
      return null
    }
    const peers = await fetchRegulatoryPeerStats(peerFilters)
    return {
      operator,
      peers,
    }
  }
  const query = `
    WITH aggregate_operator AS (
      SELECT
        'Média dos filtros' AS nome_operadora,
        NULL::text AS reg_ans,
        NULL::int AS ano,
        NULL::int AS trimestre,
        NULL::text AS periodo
        ${aggregateProjection ? `,\n        ${aggregateProjection}` : ''}
      FROM ${DEFAULT_VIEW}
      ${baseWhereClause ?? ''}
    ), peer_base AS (
      SELECT
        ${indicatorProjection}
      FROM ${DEFAULT_VIEW}
      ${peerWhereClause ?? ''}
    ), peer_stats AS (
      SELECT
        COUNT(*) AS peer_total
        ${percentileFragments.length ? `,\n        ${percentileFragments.join(',\n        ')}` : ''}
      FROM peer_base
    )
    SELECT
      row_to_json(aggregate_operator) AS operator,
      row_to_json(peer_stats) AS peers
    FROM aggregate_operator
    CROSS JOIN peer_stats
  `
  const rows = await runQuery(query)
  const payload = rows[0]
  if (!payload?.operator) {
    return null
  }
  return {
    operator: payload.operator,
    peers: payload.peers,
  }
}

async function fetchRegulatoryPeerStats(filters = {}) {
  const indicatorProjection = buildRegulatoryIndicatorProjection().join(',\n        ')
  const percentileFragments = buildRegulatoryPercentileFragments()
  const { whereClause } = buildFilterClauses(filters, { latestOnlyDefault: false })
  const query = `
    WITH peer_base AS (
      SELECT
        ${indicatorProjection}
      FROM ${DEFAULT_VIEW}
      ${whereClause ?? ''}
    )
    SELECT
      COUNT(*) AS peer_total
      ${percentileFragments.length ? `,\n        ${percentileFragments.join(',\n        ')}` : ''}
    FROM peer_base
  `
  const rows = await runQuery(query)
  return rows[0] ?? null
}

export async function fetchTrendSeries(metric, filters, comparisonContext = null) {
  if (metric === 'regulatory_score') {
    return fetchRegulatoryScoreTrend(filters, comparisonContext)
  }
  const sqlMetric = getSqlForMetric(metric ?? 'sinistralidade_pct')
  if (comparisonContext?.operatorName) {
    const sanitizedName = sanitizeSql(comparisonContext.operatorName)
    const baseFilter = buildWhereClause({ ...filters, search: '' })
    const operatorFilter = baseFilter ? baseFilter.replace(/^WHERE\s+/i, '') : ''
    const comparisonFilter = getWhereExpression(comparisonContext.filters ?? {})
    const peerWherePieces = [`nome_operadora <> '${sanitizedName}'`]
    if (comparisonFilter) {
      peerWherePieces.push(`(${comparisonFilter})`)
    }
    const peerWhere = peerWherePieces.length ? `WHERE ${peerWherePieces.join('\n        AND ')}` : ''
    const query = `
      WITH operador AS (
        SELECT ano, trimestre, periodo, ${sqlMetric} AS valor
        FROM ${DEFAULT_VIEW}
        WHERE nome_operadora = '${sanitizedName}'
        ${operatorFilter ? ` AND ${operatorFilter}` : ''}
      ), pares AS (
        SELECT ano, trimestre, periodo, AVG(${sqlMetric}) AS valor
        FROM ${DEFAULT_VIEW}
        ${peerWhere}
        ${operatorFilter ? `${peerWhere ? ' AND ' : ' WHERE '}${operatorFilter}` : ''}
        GROUP BY ano, trimestre, periodo
      )
      SELECT
        COALESCE(operador.ano, pares.ano) AS ano,
        COALESCE(operador.trimestre, pares.trimestre) AS trimestre,
        COALESCE(operador.periodo, pares.periodo) AS periodo,
        operador.valor AS operador_valor,
        pares.valor AS pares_valor
      FROM operador
      FULL OUTER JOIN pares ON operador.ano = pares.ano AND operador.trimestre = pares.trimestre
      ORDER BY ano, trimestre
    `
    return runQuery(query)
  }
  const { whereClause } = buildFilterClauses(filters, { latestOnlyDefault: false })
  if (comparisonContext) {
    const periodScopedComparisonFilters = {
      ...(comparisonContext.filters ?? {}),
    }
    if (sanitizeList(filters?.anos).length) {
      periodScopedComparisonFilters.anos = sanitizeList(filters.anos)
    }
    if (sanitizeList(filters?.trimestres).length) {
      periodScopedComparisonFilters.trimestres = sanitizeList(filters.trimestres)
    }
    const comparisonWhereClause = buildWhereClause(periodScopedComparisonFilters)
    const query = `
      WITH base AS (
        SELECT ano, trimestre, periodo, AVG(${sqlMetric}) AS valor
        FROM ${DEFAULT_VIEW}
        ${whereClause}
        GROUP BY ano, trimestre, periodo
      ), pares AS (
        SELECT ano, trimestre, periodo, AVG(${sqlMetric}) AS valor
        FROM ${DEFAULT_VIEW}
        ${comparisonWhereClause}
        GROUP BY ano, trimestre, periodo
      )
      SELECT
        COALESCE(base.ano, pares.ano) AS ano,
        COALESCE(base.trimestre, pares.trimestre) AS trimestre,
        COALESCE(base.periodo, pares.periodo) AS periodo,
        base.valor AS operador_valor,
        pares.valor AS pares_valor
      FROM base
      FULL OUTER JOIN pares ON base.ano = pares.ano AND base.trimestre = pares.trimestre
      ORDER BY ano, trimestre
    `
    return runQuery(query)
  }
  const query = `
    SELECT ano, trimestre, periodo, AVG(${sqlMetric}) AS valor
    FROM ${DEFAULT_VIEW}
    ${whereClause}
    GROUP BY ano, trimestre, periodo
    ORDER BY ano, trimestre
  `
  return runQuery(query)
}

async function fetchRegulatoryScoreTrend(filters, comparisonContext = null) {
  if (comparisonContext?.operatorName) {
    const sanitizedName = sanitizeSql(comparisonContext.operatorName)
    const indicatorProjection = buildRegulatoryIndicatorProjection().join(',\n        ')
    const aggregateProjection = buildRegulatoryIndicatorProjection({ aggregate: true }).join(',\n        ')
    const baseFilter = buildWhereClause({ ...filters, search: '' })
    const operatorFilter = baseFilter ? baseFilter.replace(/^WHERE\s+/i, '') : ''
    const operatorQuery = `
      SELECT
        ano,
        trimestre,
        periodo
        ${indicatorProjection ? `,\n        ${indicatorProjection}` : ''}
      FROM ${DEFAULT_VIEW}
      WHERE nome_operadora = '${sanitizedName}'
      ${operatorFilter ? ` AND ${operatorFilter}` : ''}
      ORDER BY ano, trimestre
    `
    const operatorRows = await runQuery(operatorQuery)
    if (!operatorRows.length) {
      return []
    }
    const comparisonFilters = {
      ...(comparisonContext.filters ?? {}),
    }
    const yearList = sanitizeList(filters?.anos)
    const quarterList = sanitizeList(filters?.trimestres)
    if (yearList.length) {
      comparisonFilters.anos = yearList
    }
    if (quarterList.length) {
      comparisonFilters.trimestres = quarterList
    }
    const { whereClause: comparisonWhereClause } = buildFilterClauses(comparisonFilters, { latestOnlyDefault: false })
    const peersQuery = `
      SELECT
        ano,
        trimestre,
        periodo
        ${aggregateProjection ? `,\n        ${aggregateProjection}` : ''}
      FROM ${DEFAULT_VIEW}
      ${comparisonWhereClause ?? ''}
      GROUP BY ano, trimestre, periodo
      ORDER BY ano, trimestre
    `
    const peerRows = await runQuery(peersQuery)
    const peerStatsCache = new Map()
    async function getPeerStats(ano, trimestre) {
      const key = `${ano}-${trimestre}`
      if (peerStatsCache.has(key)) {
        return peerStatsCache.get(key)
      }
      const periodFilters = {
        ...comparisonFilters,
        anos: [ano],
        trimestres: [trimestre],
      }
      const stats = await fetchRegulatoryPeerStats(periodFilters)
      peerStatsCache.set(key, stats)
      return stats
    }
    const seriesMap = new Map()
    for (const row of operatorRows) {
      const periodPeerStats = await getPeerStats(row.ano, row.trimestre)
      const evaluation = evaluateRegulatoryScore({ operator: row, peers: periodPeerStats })
      const key = `${row.ano}-${row.trimestre}`
      const entry =
        seriesMap.get(key) ??
        {
          ano: row.ano,
          trimestre: row.trimestre,
          periodo: row.periodo,
          operador_valor: null,
          pares_valor: null,
        }
      entry.operador_valor = evaluation?.finalScore?.value ?? null
      seriesMap.set(key, entry)
    }
    for (const row of peerRows) {
      const periodPeerStats = await getPeerStats(row.ano, row.trimestre)
      const evaluation = evaluateRegulatoryScore({ operator: row, peers: periodPeerStats })
      const key = `${row.ano}-${row.trimestre}`
      const entry =
        seriesMap.get(key) ??
        {
          ano: row.ano,
          trimestre: row.trimestre,
          periodo: row.periodo,
          operador_valor: null,
          pares_valor: null,
        }
      entry.pares_valor = evaluation?.finalScore?.value ?? null
      if (!entry.periodo) {
        entry.periodo = row.periodo
      }
      seriesMap.set(key, entry)
    }
    return Array.from(seriesMap.values()).sort((a, b) => {
      if (a.ano === b.ano) {
        return a.trimestre - b.trimestre
      }
      return a.ano - b.ano
    })
  }
  const aggregateProjection = buildRegulatoryIndicatorProjection({ aggregate: true }).join(',\n        ')
  const { whereClause } = buildFilterClauses(filters, { latestOnlyDefault: false })
  const query = `
    SELECT
      ano,
      trimestre,
      periodo
      ${aggregateProjection ? `,\n        ${aggregateProjection}` : ''}
    FROM ${DEFAULT_VIEW}
    ${whereClause ?? ''}
    GROUP BY ano, trimestre, periodo
    ORDER BY ano, trimestre
  `
  const rows = await runQuery(query)
  if (!rows.length) {
    return []
  }
  const peerStats = await fetchRegulatoryPeerStats(filters)
  return rows.map((row) => {
    const evaluation = evaluateRegulatoryScore({ operator: row, peers: peerStats })
    return {
      ano: row.ano,
      trimestre: row.trimestre,
      periodo: row.periodo,
      operador_valor: evaluation?.finalScore?.value ?? null,
      pares_valor: null,
    }
  })
}

export async function fetchOperatorSnapshot(nomeOperadora, targetPeriod = {}, comparisonFilters = {}) {
  if (!nomeOperadora) {
    return {
      operator: null,
      peers: null,
      availablePeriods: [],
      selectedPeriod: null,
    }
  }
  const sanitizedName = sanitizeSql(nomeOperadora)
  const periods = await runQuery(
    `SELECT ano, trimestre, periodo FROM ${DEFAULT_VIEW} WHERE nome_operadora = '${sanitizedName}' ORDER BY ano DESC, trimestre DESC`,
  )
  if (!periods.length) {
    return {
      operator: null,
      peers: null,
      availablePeriods: [],
      selectedPeriod: null,
    }
  }
  const resolved =
    periods.find((item) => item.ano === targetPeriod?.ano && item.trimestre === targetPeriod?.trimestre) ?? periods[0]
  const operatorQuery = `
    SELECT
      base.*
      ${(() => {
        const fragments = buildCardMetricColumnsSql()
        return fragments ? `,\n      ${fragments}` : ''
      })()}
    FROM ${DEFAULT_VIEW} base
    WHERE nome_operadora = '${sanitizedName}'
      AND ano = ${resolved.ano}
      AND trimestre = ${resolved.trimestre}
    LIMIT 1
  `
  const operator = (await runQuery(operatorQuery))[0] ?? null

  const comparisonExpression = getWhereExpression(comparisonFilters)
  const wherePieces = [
    `ano = ${resolved.ano}`,
    `trimestre = ${resolved.trimestre}`,
    `nome_operadora <> '${sanitizedName}'`,
  ]
  if (comparisonExpression) {
    wherePieces.push(`(${comparisonExpression})`)
  }
  const peerMetricSelect = getCardMetricDefinitions()
    .map((metric) => {
      const sql = getSqlForMetric(metric.id)
      if (!sql) return null
      return `AVG(${sql.trim()}) AS ${metric.id}`
    })
    .filter(Boolean)
    .join(',\n        ')
  const peerMetricProjection = peerMetricSelect ? `,\n      ${peerMetricSelect}` : ''
  const peerQuery = `
    SELECT
      COUNT(DISTINCT nome_operadora) AS peer_count${peerMetricProjection}
    FROM ${DEFAULT_VIEW}
    WHERE ${wherePieces.join('\n        AND ')}
  `
  const peers = (await runQuery(peerQuery))[0] ?? null

  return {
    operator,
    peers,
    availablePeriods: periods,
    selectedPeriod: resolved,
  }
}

export async function fetchOperatorLatestSnapshot(nomeOperadora) {
  if (!nomeOperadora) return null
  const query = `
    SELECT *
    FROM ${DEFAULT_VIEW}
    WHERE nome_operadora = '${sanitizeSql(nomeOperadora)}'
    ORDER BY ano DESC, trimestre DESC
    LIMIT 1
  `
  const rows = await runQuery(query)
  return rows[0] ?? null
}

export async function fetchRanking(metric, filters, limit = 10, order = 'DESC', options = {}) {
  const sqlMetric = getSqlForMetric(metric)
  const { whereClause } = buildFilterClauses(filters)
  const operatorName = options.operatorName ? sanitizeSql(options.operatorName) : null
  const query = `
    WITH base AS (
      SELECT nome_operadora, reg_ans, porte, modalidade, qt_beneficiarios, ${sqlMetric} AS valor
      FROM ${DEFAULT_VIEW}
      ${whereClause}
    ), ranked AS (
      SELECT
        base.*,
        ROW_NUMBER() OVER (ORDER BY valor ${order}) AS rank
      FROM base
    )
    SELECT *
    FROM ranked
    ORDER BY rank
    LIMIT ${limit}
  `
  const rows = await runQuery(query)
  let operatorRow = null
  if (operatorName) {
    const operatorQuery = `
      SELECT nome_operadora, reg_ans, porte, modalidade, qt_beneficiarios, ${sqlMetric} AS valor
      FROM ${DEFAULT_VIEW}
      WHERE nome_operadora = '${operatorName}'
      ${whereClause ? ` AND ${whereClause.replace(/^WHERE\s+/i, '')}` : ''}
      LIMIT 1
    `
    const result = await runQuery(operatorQuery)
    operatorRow = result[0] ?? null
  }
  return { rows, operatorRow }
}

export async function fetchRegulatoryScoreRanking(filters, limit = 10, order = 'DESC', options = {}) {
  const indicatorProjection = buildRegulatoryIndicatorProjection().join(',\n      ')
  const { whereClause } = buildFilterClauses(filters, { latestOnlyDefault: false })
  const query = `
    SELECT
      nome_operadora,
      reg_ans,
      porte,
      modalidade,
      qt_beneficiarios,
      ano,
      trimestre,
      periodo
      ${indicatorProjection ? `,\n      ${indicatorProjection}` : ''}
    FROM ${DEFAULT_VIEW}
    ${whereClause ?? ''}
  `
  const rows = await runQuery(query)
  if (!rows.length) {
    return { rows: [], operatorRow: null }
  }
  const peerStats = await fetchRegulatoryPeerStats(filters)
  const scoredRows = rows
    .map((row) => {
      const evaluation = evaluateRegulatoryScore({ operator: row, peers: peerStats })
      return {
        ...row,
        valor: evaluation?.finalScore?.value ?? null,
        score_label: evaluation?.finalScore?.label ?? 'SEM DADO',
      }
    })
    .filter((row) => row.valor !== null)

  scoredRows.sort((a, b) => {
    const aVal = a.valor ?? (order === 'ASC' ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY)
    const bVal = b.valor ?? (order === 'ASC' ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY)
    if (aVal === bVal) return 0
    if (order === 'ASC') {
      return aVal > bVal ? 1 : -1
    }
    return aVal > bVal ? -1 : 1
  })
  scoredRows.forEach((row, index) => {
    row.rank_position = index + 1
  })
  const operatorName = options.operatorName ?? null
  const operatorRow = operatorName ? scoredRows.find((row) => row.nome_operadora === operatorName) ?? null : null
  return {
    rows: scoredRows.slice(0, limit),
    operatorRow,
  }
}

export async function fetchScatter(xMetric, yMetric, filters, limit = 200) {
  const { whereClause } = buildFilterClauses(filters)
  const query = `
    WITH base AS (
      SELECT *
      FROM ${DEFAULT_VIEW}
      ${whereClause}
    )
    SELECT
      nome_operadora,
      porte,
      modalidade,
      qt_beneficiarios,
      ${xMetric} AS x_value,
      ${yMetric} AS y_value,
      resultado_liquido
    FROM base
    ORDER BY qt_beneficiarios DESC NULLS LAST
    LIMIT ${limit}
  `
  return runQuery(query)
}

export async function fetchTableData(filters, options = {}) {
  const includeAllColumns = options.includeAllColumns === true
  const ignorePeriodFilters = options.ignorePeriodFilters === true
  const exactOperatorName = options.operatorName ?? null

  let effectiveFilters = { ...filters }
  if (ignorePeriodFilters) {
    effectiveFilters = {
      ...effectiveFilters,
      anos: [],
      trimestres: [],
    }
  }

  const { whereClause } = buildFilterClauses(effectiveFilters, {
    latestOnlyDefault: ignorePeriodFilters ? false : true,
  })

  let finalWhereClause = whereClause
  if (exactOperatorName) {
    const clause = `nome_operadora = '${sanitizeSql(exactOperatorName)}'`
    finalWhereClause = finalWhereClause ? `${finalWhereClause} AND ${clause}` : `WHERE ${clause}`
  }

  let selectedFields = options.columns?.length ? options.columns : DETAIL_TABLE_FIELDS
  if (includeAllColumns) {
    selectedFields = await getViewColumns()
  }
  if (!selectedFields || !selectedFields.length) {
    selectedFields = ['*']
  }

  const projection = selectedFields
    .map((field) => {
      const expression = getSqlForMetric(field, null)
      if (expression) {
        return `(${expression.trim()}) AS ${field}`
      }
      return field
    })
    .join(', ')
  const limit = options.limit ?? 500
  const offset = options.offset ?? 0
  const query = `
    SELECT ${projection}
    FROM ${DEFAULT_VIEW}
    ${finalWhereClause ?? ''}
    ORDER BY ano DESC, trimestre DESC, nome_operadora
    LIMIT ${limit} OFFSET ${offset}
  `
  const rows = await runQuery(query)
  return {
    rows,
    columns: selectedFields,
  }
}

export async function fetchTableColumns() {
  return getViewColumns()
}

export function getMetricsCatalog() {
  return getCatalog().map(({ id, label, description, format, trend }) => ({ id, label, description, format, trend }))
}
