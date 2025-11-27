import { useEffect, useMemo, useRef, useState } from 'react'
import { Line, LineChart, CartesianGrid, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { ScrollArea } from '@/components/ui/scroll-area'
import { cn } from '@/lib/utils'
import { ChartBuilder } from './ChartBuilder'
import { Switch } from '@/components/ui/switch'

const operatorList = ['+', '-', '*', '/', '(', ')']

const emptyIndicator = {
  nome: '',
  code: '',
  descricao: '',
  datasetView: 'public.demonstracoes_contabeis',
  formatoValor: 'percentual',
  formulaTokens: [],
  formulaDisplay: '',
  filtrosDefault: {},
  showInCatalog: true,
  showInCards: false,
  trend: 'higher',
  published: false,
  serieConfig: {
    accountValueColumn: 'vl_saldo_final',
  },
}

const tokensContainAccount = (tokens = []) => Array.isArray(tokens) && tokens.some((t) => t?.type === 'account')

function TokenBadge({ token, onRemove }) {
  const label =
    token.type === 'column'
      ? `col:${token.value}`
      : token.type === 'number'
        ? token.value
        : token.value
  return (
    <Badge variant="secondary" className="flex items-center gap-2">
      <span>{label}</span>
      <button
        type="button"
        className="text-muted-foreground hover:text-foreground"
        onClick={onRemove}
        aria-label="Remover token"
      >
        ×
      </button>
    </Badge>
  )
}

function FormulaPreview({ tokens }) {
  if (!tokens.length) {
    return <p className="text-sm text-muted-foreground">Monte a fórmula adicionando colunas, números e operadores.</p>
  }
  return (
    <div className="flex flex-wrap gap-2">
      {tokens.map((token, idx) => (
        <Badge key={`${token.type}-${idx}`} variant="outline">
          {token.value}
        </Badge>
      ))}
    </div>
  )
}

function ChartPreview({ data }) {
  if (!data?.length) {
    return <p className="text-sm text-muted-foreground">Salve e clique em “Pré-visualizar” para gerar a série.</p>
  }
  return (
    <div className="h-[360px] w-full">
      <ResponsiveContainer>
        <LineChart data={data}>
          <CartesianGrid strokeDasharray="3 3" className="stroke-border/60" />
          <XAxis dataKey="periodo" tick={{ fontSize: 12 }} />
          <YAxis tick={{ fontSize: 12 }} />
          <Tooltip />
          <Line type="monotone" dataKey="valor" stroke="var(--color-primary, #0f172a)" dot />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}

export default function AdminApp() {
  const [columns, setColumns] = useState([])
  const [indicators, setIndicators] = useState([])
  const [current, setCurrent] = useState(emptyIndicator)
  const [accountValueColumn, setAccountValueColumn] = useState(emptyIndicator.serieConfig.accountValueColumn)
  const [dataSource, setDataSource] = useState('contabeis') // indicadores | contabeis
  const [chartData, setChartData] = useState([])
  const [loadingColumns, setLoadingColumns] = useState(false)
  const [accountOptions, setAccountOptions] = useState([])
  const [accountSearch, setAccountSearch] = useState('')
  const [saving, setSaving] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [error, setError] = useState(null)
  const [operatorFilter, setOperatorFilter] = useState('')
  const [operatorOptions, setOperatorOptions] = useState([])
  const [showOperatorOptions, setShowOperatorOptions] = useState(false)
  const operatorOptionElementsRef = useRef(null)
  const baseIndicators = useMemo(() => [], [])

  const formulaText = useMemo(() => (current.formulaTokens ?? []).map((t) => t.value).join(' '), [current.formulaTokens])

  useEffect(() => {
    const fetchIndicators = async () => {
      try {
        const res = await fetch('/api/custom-indicators')
        const payload = await res.json()
        const rows = payload.rows ?? []
        setIndicators(rows)
      } catch (err) {
        console.error(err)
        setIndicators([])
      }
    }
    fetchIndicators()
  }, [])

  useEffect(() => {
    const fetchColumnsForView = async () => {
      try {
        setLoadingColumns(true)
        const res = await fetch(`/api/admin/columns?view=${encodeURIComponent(current.datasetView)}`)
        const payload = await res.json()
        setColumns(payload.columns ?? [])
      } catch (err) {
        setError(err)
      } finally {
        setLoadingColumns(false)
      }
    }
    if (dataSource === 'indicadores') {
      fetchColumnsForView()
    } else {
      setColumns(['vl_saldo_inicial', 'vl_saldo_final', 'cd_conta_contabil', 'ano', 'trimestre'])
    }
  }, [current.datasetView, dataSource])

  useEffect(() => {
    const fetchAccounts = async () => {
      try {
        const query = accountSearch.trim()
        const res = await fetch(`/api/admin/accounts${query ? `?q=${encodeURIComponent(query)}` : ''}`)
        const payload = await res.json()
        setAccountOptions(payload.rows ?? [])
      } catch (err) {
        console.error(err)
      }
    }
    if (dataSource === 'contabeis') fetchAccounts()
  }, [dataSource, accountSearch])

  useEffect(() => {
    const fetchOperators = async () => {
      try {
        const query = operatorFilter.trim()
        if (!query) {
          setOperatorOptions([])
          return
        }
        const res = await fetch(`/api/admin/operators?q=${encodeURIComponent(query)}`)
        const payload = await res.json()
        setOperatorOptions(payload.rows ?? [])
      } catch (err) {
        console.error(err)
      }
    }
    fetchOperators()
  }, [operatorFilter])

  const handleAddToken = (token) => {
    setCurrent((prev) => ({ ...prev, formulaTokens: [...(prev.formulaTokens ?? []), token] }))
  }

  const handleRemoveToken = (index) => {
    setCurrent((prev) => ({
      ...prev,
      formulaTokens: prev.formulaTokens.filter((_, idx) => idx !== index),
    }))
  }

  const handleSelectIndicator = (indicator) => {
    setCurrent({
      id: indicator._base ? null : indicator.id,
      nome: indicator.nome ?? '',
      code: indicator.code ?? '',
      descricao: indicator.descricao ?? '',
      datasetView: indicator.dataset_view || indicator.datasetView || emptyIndicator.datasetView,
      formatoValor: indicator.formato_valor || indicator.formatoValor || 'percentual',
      formulaTokens: parseJsonField(indicator.formula_tokens, []) ?? [],
      formulaDisplay: indicator.formula_display ?? '',
      filtrosDefault: parseJsonField(indicator.filtros_default, {}) ?? {},
      showInCatalog: indicator.show_in_catalog !== false,
      showInCards: !!indicator.show_in_cards,
      trend: indicator.trend ?? 'higher',
      published: !!indicator.published,
      serieConfig: parseJsonField(indicator.serie_config, emptyIndicator.serieConfig),
    })
    const parsedSerie = parseJsonField(indicator.serie_config, emptyIndicator.serieConfig)
    setAccountValueColumn(parsedSerie?.accountValueColumn ?? 'vl_saldo_final')
    setDataSource(
      (indicator.dataset_view ?? '').includes('demonstracoes_contabeis') ? 'contabeis' : 'indicadores',
    )
    setChartData([])
    setError(null)
  }

  const handleChange = (field, value) => {
    setCurrent((prev) => ({ ...prev, [field]: value }))
  }

  const handleFilterChange = (field, value) => {
    return value
  }

  const handleDataSourceChange = (source) => {
    setDataSource(source)
    if (source === 'contabeis') {
      setCurrent((prev) => ({ ...prev, datasetView: 'public.demonstracoes_contabeis' }))
    } else {
      setCurrent((prev) => ({ ...prev, datasetView: 'indicadores_metricas_v2' }))
    }
  }

  const handleSave = async () => {
    if (!current.nome || !current.formulaTokens.length) {
      setError(new Error('Nome e fórmula são obrigatórios.'))
      return
    }
    setSaving(true)
    setError(null)
    try {
      const hasAccountTokens = tokensContainAccount(current.formulaTokens)
      const effectiveDatasetView = hasAccountTokens ? 'public.demonstracoes_contabeis' : current.datasetView
      const payload = {
        nome: current.nome,
        code: current.code || null,
        descricao: current.descricao,
        datasetView: effectiveDatasetView,
        formatoValor: current.formatoValor,
        formulaTokens: current.formulaTokens,
        formulaDisplay: formulaText,
        filtrosDefault: {},
        showInCatalog: current.showInCatalog !== false,
        showInCards: !!current.showInCards,
        trend: current.trend ?? null,
        published: !!current.published,
        serieConfig: { ...(current.serieConfig ?? {}), accountValueColumn },
      }
      const res = await fetch(current.id ? `/api/custom-indicators/${current.id}` : '/api/custom-indicators', {
        method: current.id ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Falha ao salvar indicador.')
      const refreshed = await fetch('/api/custom-indicators').then((r) => r.json())
      setIndicators(refreshed.rows ?? [])
      setCurrent((prev) => ({ ...prev, id: data.id }))
    } catch (err) {
      setError(err)
    } finally {
      setSaving(false)
    }
  }

  const handlePreview = async () => {
    if (!current.formulaTokens.length) {
      setError(new Error('Adicione ao menos um token antes de pré-visualizar.'))
      return
    }
    setPreviewing(true)
    setError(null)
    try {
      const hasAccountTokens = tokensContainAccount(current.formulaTokens)
      const effectiveDatasetView = hasAccountTokens ? 'public.demonstracoes_contabeis' : current.datasetView
      const res = await fetch('/api/custom-indicators/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          datasetView: effectiveDatasetView,
          formulaTokens: current.formulaTokens,
          filtrosDefault: {},
          accountValueColumn,
          filters: operatorFilter ? { operatorName: operatorFilter } : {},
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Falha ao gerar prévia.')
      const sorted = (data.rows ?? []).map((row) => ({
        ...row,
        valor: Number(row.valor),
      }))
      setChartData(sorted)
    } catch (err) {
      setError(err)
    } finally {
      setPreviewing(false)
    }
  }

  return (
    <div className="min-h-screen bg-muted/20 px-4 py-6">
      <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Admin</p>
            <h1 className="text-2xl font-semibold">Construtor de indicadores & gráficos</h1>
            <p className="text-sm text-muted-foreground">Crie indicadores, publique e monte gráficos combinando-os.</p>
          </div>
          <Button variant="outline" onClick={() => (window.location.href = '/')}>
            Voltar ao dashboard
          </Button>
        </div>

        <div className="grid gap-4 md:grid-cols-[280px,1fr,1fr]">
          <Card className="h-full">
            <CardHeader>
              <CardTitle className="text-base">Indicadores salvos</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <Button
                variant={!current.id ? 'default' : 'secondary'}
                className="w-full"
                onClick={() => {
                  setCurrent({ ...emptyIndicator, formulaTokens: [] })
                  setDataSource('indicadores')
                  setAccountValueColumn(emptyIndicator.serieConfig.accountValueColumn)
                  setChartData([])
                  setError(null)
                }}
              >
                Novo indicador
              </Button>
              <Separator />
              <ScrollArea className="h-[480px] pr-2">
                <div className="space-y-2">
                  {indicators.map((indicator) => (
                    <button
                      key={indicator.id || indicator.nome}
                      className={cn(
                        'w-full rounded-md border px-3 py-2 text-left text-sm transition hover:border-primary',
                        current.id === indicator.id || (!current.id && current.nome === indicator.nome)
                          ? 'border-primary bg-primary/5'
                          : 'border-border/70 bg-background',
                      )}
                      onClick={() => handleSelectIndicator(indicator)}
                    >
                      <div className="flex items-center gap-2">
                        <p className="font-medium">{indicator.nome}</p>
                        {indicator.published ? <Badge variant="outline">Publicado</Badge> : <Badge variant="secondary">Rascunho</Badge>}
                        {indicator.system_base ? <Badge variant="outline">Base</Badge> : null}
                      </div>
                      <p className="text-xs text-muted-foreground">{indicator.descricao}</p>
                    </button>
                  ))}
                  {!indicators.length ? (
                    <p className="text-sm text-muted-foreground">Nenhum indicador salvo ainda.</p>
                  ) : null}
                </div>
              </ScrollArea>
            </CardContent>
          </Card>

          <Card className="h-full">
            <CardHeader>
              <CardTitle className="text-base">Editor</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label>Nome</Label>
                <Input
                  value={current.nome}
                  onChange={(e) => handleChange('nome', e.target.value)}
                  placeholder="Ex: Margem operacional ajustada"
                />
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <div className="space-y-2">
                  <Label>Código (opcional)</Label>
                  <Input
                    value={current.code}
                    onChange={(e) => handleChange('code', e.target.value)}
                    placeholder="Ex: DM, ROE, LC"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Publicação</Label>
                  <div className="flex items-center justify-between rounded-md border border-border/60 px-3 py-2">
                    <span className="text-sm text-muted-foreground">
                      {current.published ? 'Publicado no dashboard' : 'Rascunho'}
                    </span>
                    <Switch checked={current.published} onCheckedChange={(v) => handleChange('published', v)} />
                  </div>
                </div>
              </div>
              <div className="space-y-2">
                <Label>Descrição</Label>
                <Textarea
                  value={current.descricao}
                  onChange={(e) => handleChange('descricao', e.target.value)}
                  placeholder="Contexto para quem usa esse indicador"
                />
              </div>
              <div className="grid gap-3 md:grid-cols-3">
                <div className="space-y-2">
                  <Label>View base</Label>
                  <Input
                    value={current.datasetView}
                    onChange={(e) => handleChange('datasetView', e.target.value)}
                    placeholder="indicadores_metricas"
                  />
                  <p className="text-xs text-muted-foreground">
                    Colunas carregadas de: {loadingColumns ? 'carregando...' : current.datasetView}
                  </p>
                </div>
                <div className="space-y-2">
                  <Label>Formato do valor</Label>
                  <Input
                    value={current.formatoValor}
                    onChange={(e) => handleChange('formatoValor', e.target.value)}
                    placeholder="percentual | moeda | absoluto"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Tendência (bom se...)</Label>
                  <select
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm"
                    value={current.trend}
                    onChange={(e) => handleChange('trend', e.target.value)}
                  >
                    <option value="higher">Maior é melhor</option>
                    <option value="lower">Menor é melhor</option>
                  </select>
                </div>
              </div>

              <Separator />
              <div className="grid gap-3 md:grid-cols-3">
                <div className="space-y-2">
                  <Label>Exibir no catálogo</Label>
                  <div className="flex items-center justify-between rounded-md border border-border/60 px-3 py-2">
                    <span className="text-sm text-muted-foreground">Visível para montar gráficos</span>
                    <Switch checked={current.showInCatalog} onCheckedChange={(v) => handleChange('showInCatalog', v)} />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label>Disponível nos cards</Label>
                  <div className="flex items-center justify-between rounded-md border border-border/60 px-3 py-2">
                    <span className="text-sm text-muted-foreground">Ranking/KPIs</span>
                    <Switch checked={current.showInCards} onCheckedChange={(v) => handleChange('showInCards', v)} />
                  </div>
                </div>
              </div>
              <Separator />
              <div className="space-y-2">
                <Label>Filtro rápido (operadora)</Label>
                <div className="relative">
                  <Input
                    placeholder="Nome ou parte do nome"
                    value={operatorFilter}
                    onChange={(e) => {
                      setOperatorFilter(e.target.value)
                      setShowOperatorOptions(true)
                    }}
                    onFocus={() => setShowOperatorOptions(true)}
                    onBlur={() => setTimeout(() => setShowOperatorOptions(false), 150)}
                  />
                  {showOperatorOptions && operatorOptions.length > 0 ? (
                    <div className="absolute z-20 mt-1 w-full rounded-md border border-border/70 bg-background shadow-lg">
                      <div className="max-h-56 overflow-y-auto">
                        {operatorOptions.map((op) => (
                          <button
                            key={op.nome}
                            type="button"
                            className="block w-full px-3 py-2 text-left text-sm hover:bg-muted"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              setOperatorFilter(op.nome)
                              setShowOperatorOptions(false)
                            }}
                          >
                            {op.nome}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
                <p className="text-xs text-muted-foreground">Use este filtro só para a pré-visualização.</p>
              </div>

              <Separator />
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <Label>Fonte</Label>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant={dataSource === 'indicadores' ? 'default' : 'outline'}
                      onClick={() => handleDataSourceChange('indicadores')}
                    >
                      Indicadores
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={dataSource === 'contabeis' ? 'default' : 'outline'}
                      onClick={() => handleDataSourceChange('contabeis')}
                    >
                      Demonstrações contábeis
                    </Button>
                  </div>
                </div>
                {dataSource === 'indicadores' ? (
                  <div className="flex gap-2">
                    <select
                      className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm"
                      onChange={(e) => {
                        if (!e.target.value) return
                        handleAddToken({ type: 'column', value: e.target.value })
                        e.target.value = ''
                      }}
                      defaultValue=""
                    >
                      <option value="">Selecionar indicador...</option>
                      {columns.map((col) => (
                        <option key={col} value={col}>
                          {col}
                        </option>
                      ))}
                    </select>
                    <Input
                      placeholder="Número (ex: -1)"
                      className="w-40"
                      type="number"
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          const v = e.currentTarget.value
                          if (v !== '') handleAddToken({ type: 'number', value: v })
                          e.currentTarget.value = ''
                        }
                      }}
                    />
                  </div>
                ) : (
                  <div className="space-y-2">
                    <Label>Conta contábil (cd_conta_contabil)</Label>
                    <Input
                      placeholder="Buscar conta por código ou descrição"
                      value={accountSearch}
                      onChange={(e) => setAccountSearch(e.target.value)}
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm"
                        onChange={(e) => {
                          if (!e.target.value) return
                          handleAddToken({ type: 'account', value: e.target.value })
                          e.target.value = ''
                        }}
                        defaultValue=""
                      >
                        <option value="">Selecionar conta...</option>
                        {accountOptions.map((acc) => (
                          <option key={acc.code} value={acc.code}>
                            {acc.code} — {acc.descricao || 'Sem descrição'}
                          </option>
                        ))}
                      </select>
                      <div className="min-w-[200px]">
                        <select
                          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm"
                          value={accountValueColumn}
                          onChange={(e) => setAccountValueColumn(e.target.value)}
                        >
                          <option value="vl_saldo_final">Usar vl_saldo_final</option>
                          <option value="vl_saldo_inicial">Usar vl_saldo_inicial</option>
                        </select>
                      </div>
                      <Input
                        placeholder="Número (ex: -1)"
                        className="w-32"
                        type="number"
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            const v = e.currentTarget.value
                            if (v !== '') handleAddToken({ type: 'number', value: v })
                            e.currentTarget.value = ''
                          }
                        }}
                      />
                    </div>
                    <p className="text-xs text-muted-foreground">Selecione a conta ou insira número como fator de cálculo.</p>
                  </div>
                )}
              </div>
              <div className="space-y-2">
                <Label>Operadores</Label>
                <div className="flex flex-wrap gap-2">
                  {operatorList.map((op) => (
                    <Button key={op} variant="outline" size="sm" onClick={() => handleAddToken({ type: 'operator', value: op })}>
                      {op}
                    </Button>
                  ))}
                  <Button variant="ghost" size="sm" onClick={() => handleChange('formulaTokens', [])}>
                    Limpar fórmula
                  </Button>
                </div>
              </div>

              <div className="space-y-2">
                <Label>Fórmula</Label>
                <div className="rounded-md border border-border/60 bg-muted/30 p-3">
                  {(current.formulaTokens ?? []).length === 0 ? (
                    <p className="text-sm text-muted-foreground">Monte a fórmula adicionando colunas, números e operadores.</p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {current.formulaTokens.map((token, idx) => (
                        <TokenBadge key={`${token.type}-${idx}`} token={token} onRemove={() => handleRemoveToken(idx)} />
                      ))}
                    </div>
                  )}
                </div>
              </div>


              {error ? <p className="text-sm text-destructive">{error.message}</p> : null}

              <div className="flex gap-3">
                <Button onClick={handleSave} disabled={saving}>
                  {saving ? 'Salvando...' : current.id ? 'Atualizar indicador' : 'Salvar indicador'}
                </Button>
                <Button variant="secondary" onClick={handlePreview} disabled={previewing}>
                  {previewing ? 'Gerando...' : 'Pré-visualizar'}
                </Button>
              </div>
            </CardContent>
          </Card>

              <Card className="h-full">
                <CardHeader>
                  <CardTitle className="text-base">Prévia do gráfico</CardTitle>
                </CardHeader>
                <CardContent>
              <ChartPreview data={chartData} />
              <div className="mt-4 space-y-2">
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Expressão</p>
                <div className="rounded-md border border-border/60 bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
                  {formulaText || '–'}
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        <Separator className="my-4" />
        <ChartBuilder indicators={indicators} />
      </div>
    </div>
  )
}
const parseJsonField = (value, fallback) => {
  if (value === null || value === undefined) return fallback
  if (Array.isArray(value) || typeof value === 'object') return value
  try {
    return JSON.parse(value)
  } catch {
    return fallback
  }
}

const parseCsvStrings = (value) =>
  String(value ?? '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean)

const parseCsvNumbers = (value) =>
  String(value ?? '')
    .split(',')
    .map((v) => Number(v.trim()))
    .filter((n) => Number.isFinite(n))
