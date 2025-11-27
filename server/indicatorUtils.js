export const ALLOWED_OPERATORS = new Set(['+', '-', '*', '/', '(', ')'])

export const slugify = (value) =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)+/g, '')

export const quoteIdentifier = (value) => `"${String(value).replace(/"/g, '""')}"`

export function parseDatasetView(rawView, fallback = 'indicadores_metricas') {
  const cleaned = (rawView || fallback || '').replace(/"/g, '')
  if (cleaned.includes('.')) {
    const [schema, table] = cleaned.split('.')
    return {
      schema: schema?.trim() || 'public',
      table: table?.trim() || null,
    }
  }
  return { schema: 'public', table: cleaned.trim() }
}

export function buildExpressionFromTokens(tokens = [], allowedColumns = [], options = {}) {
  const {
    allowAccountTokens = false,
    accountValueColumn = 'vl_saldo_final',
    accountField = 'cd_conta_contabil',
    columnPrefix = 'base.',
  } = options
  if (!Array.isArray(tokens) || tokens.length === 0) {
    throw new Error('Formula tokens vazios ou inválidos.')
  }
  const allowed = new Set(allowedColumns)
  const prefix = columnPrefix || ''
  const qualify = (col) => `${prefix}${quoteIdentifier(col)}`

  const renderTokens = (tokenList) => {
    if (!Array.isArray(tokenList) || tokenList.length === 0) throw new Error('Lista de tokens inválida.')
    const parts = tokenList.map((token) => {
      if (!token || typeof token !== 'object') throw new Error('Token inválido.')
      const { type, value } = token
      if (type === 'number') {
        const n = Number(value)
        if (!Number.isFinite(n)) throw new Error('Número inválido na fórmula.')
        return n.toString()
      }
      if (type === 'account') {
        if (!allowAccountTokens) throw new Error('Tokens de conta contábil não permitidos para esta view.')
        const code = String(value ?? '').trim()
        if (!/^[0-9]+$/.test(code)) throw new Error('Código de conta contábil inválido.')
        return `COALESCE(SUM(CASE WHEN ${qualify(accountField)} = '${code}' THEN ${qualify(accountValueColumn || 'vl_saldo_final')} END), 0)`
      }
      if (type === 'column') {
        if (!allowed.has(value)) throw new Error(`Coluna não permitida na fórmula: ${value}`)
        return qualify(value)
      }
      if (type === 'operator') {
        if (!ALLOWED_OPERATORS.has(value)) throw new Error(`Operador não permitido: ${value}`)
        return value
      }
      if (type === 'func') {
        const funcName = String(value ?? '').toLowerCase()
        const args = Array.isArray(token.args) ? token.args : []
        const renderArg = (argTokens) => `(${renderTokens(argTokens)})`
        if (funcName === 'abs') {
          if (args.length !== 1) throw new Error('Função ABS requer 1 argumento.')
          return `ABS${renderArg(args[0])}`
        }
        if (funcName === 'safe_percent') {
          if (args.length !== 2) throw new Error('Função safe_percent requer 2 argumentos.')
          const [num, den] = args
          return `
CASE
  WHEN ${renderTokens(den)} IS NULL OR ${renderTokens(den)} = 0 THEN NULL
  ELSE ((${renderTokens(num)}) / (${renderTokens(den)})) * 100
END`.trim()
        }
        if (funcName === 'safe_ratio') {
          if (args.length !== 2) throw new Error('Função safe_ratio requer 2 argumentos.')
          const [num, den] = args
          return `
CASE
  WHEN ${renderTokens(den)} IS NULL OR ${renderTokens(den)} = 0 THEN NULL
  ELSE ((${renderTokens(num)}) / (${renderTokens(den)}))
END`.trim()
        }
        if (funcName === 'safe_days') {
          if (args.length !== 3) throw new Error('Função safe_days requer 3 argumentos (num, den, days).')
          const [num, den, daysTokens] = args
          const daysValue = Number(renderTokens(daysTokens))
          if (!Number.isFinite(daysValue)) throw new Error('Valor inválido para days em safe_days.')
          return `
CASE
  WHEN ${renderTokens(den)} IS NULL OR ${renderTokens(den)} = 0 THEN NULL
  ELSE ((${renderTokens(num)}) * ${daysValue}) / (${renderTokens(den)})
END`.trim()
        }
        throw new Error(`Função não permitida: ${funcName}`)
      }
      throw new Error(`Tipo de token não suportado: ${type}`)
    })
    return parts.join(' ')
  }

  const expression = renderTokens(tokens)
  if (!expression.trim()) throw new Error('Fórmula vazia.')
  return expression
}
