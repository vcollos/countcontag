import { useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Separator } from '@/components/ui/separator'
import { ScrollArea } from '@/components/ui/scroll-area'
import { cn } from '@/lib/utils'
import { LineChart, Line, BarChart, Bar, CartesianGrid, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend } from 'recharts'

const chartTypes = [
  { value: 'line', label: 'Linha' },
  { value: 'bar', label: 'Barras' },
  { value: 'combo', label: 'Combinado' },
]

const defaultChart = {
  titulo: '',
  subtitulo: '',
  tipo: 'line',
  col_span: 1,
  layout_order: 0,
  published: false,
  series: [],
}

function SeriesList({ series, indicators, onChange }) {
  const handleAdd = () => {
    onChange([...(series ?? []), { indicatorId: null, label: '', color: '#0f172a', axis: 'left', viz: 'line' }])
  }

  const updateSeries = (index, patch) => {
    onChange(series.map((s, i) => (i === index ? { ...s, ...patch } : s)))
  }

  const removeSeries = (index) => onChange(series.filter((_, i) => i !== index))

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium">Séries</p>
        <Button size="sm" variant="outline" onClick={handleAdd}>
          Adicionar série
        </Button>
      </div>
      {!series.length ? <p className="text-sm text-muted-foreground">Nenhuma série adicionada.</p> : null}
      <div className="space-y-2">
        {series.map((serie, idx) => (
          <div key={idx} className="rounded-md border border-border/60 p-3">
            <div className="grid gap-2 md:grid-cols-2">
              <div className="space-y-1">
                <Label>Indicador</Label>
                <select
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm"
                  value={serie.indicatorId ?? ''}
                  onChange={(e) => updateSeries(idx, { indicatorId: Number(e.target.value) || null })}
                >
                  <option value="">Selecione...</option>
                  {indicators.map((ind) => (
                    <option key={ind.id} value={ind.id}>
                      {ind.nome}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label>Rótulo</Label>
                <Input
                  value={serie.label ?? ''}
                  onChange={(e) => updateSeries(idx, { label: e.target.value })}
                  placeholder="Nome da série"
                />
              </div>
              <div className="space-y-1">
                <Label>Cor</Label>
                <Input
                  type="color"
                  value={serie.color || '#0f172a'}
                  onChange={(e) => updateSeries(idx, { color: e.target.value })}
                  className="h-10 w-full"
                />
              </div>
              <div className="space-y-1">
                <Label>Eixo</Label>
                <select
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm"
                  value={serie.axis || 'left'}
                  onChange={(e) => updateSeries(idx, { axis: e.target.value })}
                >
                  <option value="left">Esquerdo</option>
                  <option value="right">Direito</option>
                </select>
              </div>
              <div className="space-y-1">
                <Label>Visualização</Label>
                <select
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm"
                  value={serie.viz || 'line'}
                  onChange={(e) => updateSeries(idx, { viz: e.target.value })}
                >
                  <option value="line">Linha</option>
                  <option value="bar">Barra</option>
                </select>
              </div>
            </div>
            <div className="mt-2 flex justify-end">
              <Button variant="ghost" size="sm" onClick={() => removeSeries(idx)}>
                Remover
              </Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function ChartPreview({ chart, data }) {
  const hasRightAxis = chart.series?.some((s) => s.axis === 'right')
  const renderLine = (serie) => (
    <Line
      key={serie.label}
      type="monotone"
      dataKey={serie.label}
      stroke={serie.color || '#0f172a'}
      yAxisId={serie.axis === 'right' ? 'R' : 'L'}
      dot
    />
  )
  const renderBar = (serie) => (
    <Bar
      key={serie.label}
      dataKey={serie.label}
      fill={serie.color || '#0f172a'}
      yAxisId={serie.axis === 'right' ? 'R' : 'L'}
      barSize={26}
    />
  )

  if (!data?.length || !chart?.series?.length) {
    return <p className="text-sm text-muted-foreground">Adicione séries e pré-visualize o gráfico.</p>
  }

  if (chart.tipo === 'bar') {
    return (
      <div className="h-[320px] w-full">
        <ResponsiveContainer>
          <BarChart data={data}>
            <CartesianGrid strokeDasharray="3 3" className="stroke-border/60" />
            <XAxis dataKey="periodo" />
            <YAxis yAxisId="L" orientation="left" />
            {hasRightAxis ? <YAxis yAxisId="R" orientation="right" /> : null}
            <Tooltip />
            <Legend />
            {chart.series.filter((s) => s.viz !== 'line').map(renderBar)}
          </BarChart>
        </ResponsiveContainer>
      </div>
    )
  }

  if (chart.tipo === 'combo') {
    return (
      <div className="h-[320px] w-full">
        <ResponsiveContainer>
          <BarChart data={data}>
            <CartesianGrid strokeDasharray="3 3" className="stroke-border/60" />
            <XAxis dataKey="periodo" />
            <YAxis yAxisId="L" orientation="left" />
            {hasRightAxis ? <YAxis yAxisId="R" orientation="right" /> : null}
            <Tooltip />
            <Legend />
            {chart.series.filter((s) => s.viz === 'bar').map(renderBar)}
            {chart.series.filter((s) => s.viz !== 'bar').map(renderLine)}
          </BarChart>
        </ResponsiveContainer>
      </div>
    )
  }

  return (
    <div className="h-[320px] w-full">
      <ResponsiveContainer>
        <LineChart data={data}>
          <CartesianGrid strokeDasharray="3 3" className="stroke-border/60" />
          <XAxis dataKey="periodo" />
          <YAxis yAxisId="L" orientation="left" />
          {hasRightAxis ? <YAxis yAxisId="R" orientation="right" /> : null}
          <Tooltip />
          <Legend />
          {chart.series.map(renderLine)}
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}

export function ChartBuilder({ indicators }) {
  const [charts, setCharts] = useState([])
  const [current, setCurrent] = useState(defaultChart)
  const [seriesData, setSeriesData] = useState([])
  const [loadingPreview, setLoadingPreview] = useState(false)
  const [error, setError] = useState(null)

  const publishedIndicatorOptions = useMemo(() => indicators.filter((ind) => ind.published), [indicators])

  useEffect(() => {
    const fetchCharts = async () => {
      try {
        const res = await fetch('/api/custom-charts')
        const payload = await res.json()
        setCharts(payload.rows ?? [])
      } catch (err) {
        setError(err)
      }
    }
    fetchCharts()
  }, [])

  const handleSelectChart = (chart) => {
    setCurrent({
      id: chart.id,
      titulo: chart.titulo,
      subtitulo: chart.subtitulo ?? '',
      tipo: chart.tipo ?? 'line',
      col_span: chart.col_span ?? 1,
      layout_order: chart.layout_order ?? 0,
      published: !!chart.published,
      series: chart.series ?? [],
    })
    setSeriesData([])
    setError(null)
  }

  const handleSaveChart = async () => {
    if (!current.titulo || !current.series?.length) {
      setError(new Error('Título e pelo menos uma série são obrigatórios.'))
      return
    }
    setError(null)
    const payload = {
      titulo: current.titulo,
      subtitulo: current.subtitulo,
      tipo: current.tipo,
      col_span: current.col_span,
      layout_order: current.layout_order,
      series: current.series,
      published: current.published,
    }
    const url = current.id ? `/api/custom-charts/${current.id}` : '/api/custom-charts'
    const method = current.id ? 'PUT' : 'POST'
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const data = await res.json()
    if (!res.ok) {
      setError(new Error(data.error || 'Falha ao salvar gráfico.'))
      return
    }
    const refreshed = await fetch('/api/custom-charts').then((r) => r.json())
    setCharts(refreshed.rows ?? [])
    setCurrent((prev) => ({ ...prev, id: data.id }))
  }

  const handlePreview = async () => {
    setLoadingPreview(true)
    setError(null)
    try {
      // monta query simples usando preview de indicador
      const seriesResults = await Promise.all(
        (current.series ?? []).map(async (serie) => {
          if (!serie.indicatorId) return { label: serie.label, rows: [] }
          const res = await fetch(`/api/custom-indicators/${serie.indicatorId}/run`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filters: {} }),
          })
          const payload = await res.json()
          if (!res.ok) throw new Error(payload.error || 'Falha ao executar indicador.')
          return { label: serie.label || `indicador-${serie.indicatorId}`, rows: payload.rows }
        }),
      )
      const merged = {}
      seriesResults.forEach((serie) => {
        serie.rows.forEach((row) => {
          const key = row.periodo
          if (!merged[key]) merged[key] = { periodo: row.periodo }
          merged[key][serie.label] = Number(row.valor)
        })
      })
      const mergedArr = Object.values(merged).sort((a, b) => (a.periodo ?? '').localeCompare(b.periodo ?? ''))
      setSeriesData(mergedArr)
    } catch (err) {
      setError(err)
    } finally {
      setLoadingPreview(false)
    }
  }

  return (
    <div className="grid gap-4 md:grid-cols-[280px,1fr,1fr]">
      <Card className="h-full">
        <CardHeader>
          <CardTitle className="text-base">Gráficos salvos</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <Button variant="secondary" className="w-full" onClick={() => setCurrent(defaultChart)}>
            Novo gráfico
          </Button>
          <Separator />
          <ScrollArea className="h-[480px] pr-2">
            <div className="space-y-2">
              {charts.map((chart) => (
                <button
                  key={chart.id}
                  className={cn(
                    'w-full rounded-md border px-3 py-2 text-left text-sm transition hover:border-primary',
                    current.id === chart.id ? 'border-primary bg-primary/5' : 'border-border/70 bg-background',
                  )}
                  onClick={() => handleSelectChart(chart)}
                >
                  <p className="font-medium">{chart.titulo}</p>
                  <p className="text-xs text-muted-foreground">{chart.tipo}</p>
                </button>
              ))}
              {!charts.length ? <p className="text-sm text-muted-foreground">Nenhum gráfico salvo ainda.</p> : null}
            </div>
          </ScrollArea>
        </CardContent>
      </Card>

      <Card className="h-full">
        <CardHeader>
          <CardTitle className="text-base">Configurar gráfico</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-2">
              <Label>Título</Label>
              <Input value={current.titulo} onChange={(e) => setCurrent((p) => ({ ...p, titulo: e.target.value }))} />
            </div>
            <div className="space-y-2">
              <Label>Subtítulo</Label>
              <Input
                value={current.subtitulo ?? ''}
                onChange={(e) => setCurrent((p) => ({ ...p, subtitulo: e.target.value }))}
              />
            </div>
            <div className="space-y-2">
              <Label>Tipo</Label>
              <select
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm"
                value={current.tipo}
                onChange={(e) => setCurrent((p) => ({ ...p, tipo: e.target.value }))}
              >
                {chartTypes.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <Label>Colunas no grid</Label>
              <select
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm"
                value={current.col_span}
                onChange={(e) => setCurrent((p) => ({ ...p, col_span: Number(e.target.value) || 1 }))}
              >
                <option value="1">1 coluna</option>
                <option value="2">2 colunas</option>
              </select>
            </div>
            <div className="space-y-2">
              <Label>Ordem no grid</Label>
              <Input
                type="number"
                value={current.layout_order}
                onChange={(e) => setCurrent((p) => ({ ...p, layout_order: Number(e.target.value) || 0 }))}
              />
            </div>
            <div className="flex items-center gap-2">
              <Switch checked={current.published} onCheckedChange={(v) => setCurrent((p) => ({ ...p, published: v }))} />
              <span className="text-sm">Publicar para usuários</span>
            </div>
          </div>

          <Separator />

          <SeriesList series={current.series} indicators={publishedIndicatorOptions} onChange={(series) => setCurrent((p) => ({ ...p, series }))} />

          {error ? <p className="text-sm text-destructive">{error.message}</p> : null}

          <div className="flex gap-3">
            <Button onClick={handleSaveChart}>{current.id ? 'Atualizar gráfico' : 'Salvar gráfico'}</Button>
            <Button variant="secondary" onClick={handlePreview} disabled={loadingPreview}>
              {loadingPreview ? 'Gerando...' : 'Pré-visualizar'}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="h-full">
        <CardHeader>
          <CardTitle className="text-base">Prévia</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <ChartPreview chart={current} data={seriesData} />
        </CardContent>
      </Card>
    </div>
  )
}
