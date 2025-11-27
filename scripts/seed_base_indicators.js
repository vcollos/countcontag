import { Pool } from 'pg'

const DATABASE_URL = process.env.DATABASE_URL ?? 'postgresql://ansdashboard:ansdashboard@localhost:5432/ans_dashboard'
const DEFAULT_VIEW = process.env.METRICS_VIEW ?? 'public.demonstracoes_contabeis'

const slugify = (value) =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)+/g, '')

const acc = (code) => ({ type: 'account', value: String(code) })
const num = (value) => ({ type: 'number', value })
const op = (value) => ({ type: 'operator', value })
const func = (value, args) => ({ type: 'func', value, args })

const baseIndicators = [
  {
    slug: 'margem-lucro-pct',
    code: 'MLL',
    nome: 'Margem de Lucro Líquida (MLL)',
    descricao: '(3 - 4) / 311',
    formato_valor: 'percent',
    trend: 'higher',
    show_in_catalog: true,
    show_in_cards: true,
    formula_tokens: [
      func('safe_percent', [
        [acc(3), op('-'), acc(4)],
        [acc(311)],
      ]),
    ],
  },
  {
    slug: 'retorno-pl-pct',
    code: 'ROE',
    nome: 'Retorno sobre PL (ROE)',
    descricao: '(3 - 4) / 25',
    formato_valor: 'percent',
    trend: 'higher',
    show_in_catalog: true,
    show_in_cards: true,
    formula_tokens: [
      func('safe_percent', [
        [acc(3), op('-'), acc(4)],
        [acc(25)],
      ]),
    ],
  },
  {
    slug: 'sinistralidade-pct',
    code: 'DM',
    nome: 'Sinistralidade (DM)',
    descricao: '(41 + ABS(3117)) / (31 - 32 + ABS(3117)) — RN 518',
    formato_valor: 'percent',
    trend: 'lower',
    show_in_catalog: true,
    show_in_cards: true,
    formula_tokens: [
      func('safe_percent', [
        [acc(41), op('+'), func('abs', [[acc(3117)]])],
        [acc(31), op('-'), acc(32), op('+'), func('abs', [[acc(3117)]])],
      ]),
    ],
  },
  {
    slug: 'sinistralidade-acumulada-pct',
    code: 'DM_ACUM',
    nome: 'Sinistralidade acumulada (DM_ACUM)',
    descricao: 'Fórmula ANS com contas 41, 31, 32 e 3117.',
    formato_valor: 'percent',
    trend: 'lower',
    show_in_catalog: true,
    show_in_cards: false,
    formula_tokens: [
      func('safe_percent', [
        [acc(41), op('+'), func('abs', [[acc(3117)]])],
        [acc(31), op('-'), acc(32), op('+'), func('abs', [[acc(3117)]])],
      ]),
    ],
  },
  {
    slug: 'sinistralidade-trimestral-pct',
    code: 'DM_TRIM',
    nome: 'Sinistralidade do trimestre (DM_TRIM)',
    descricao: 'Fluxo trimestral aproximado com contas 41, 31, 32 e 3117.',
    formato_valor: 'percent',
    trend: 'lower',
    show_in_catalog: true,
    show_in_cards: false,
    formula_tokens: [
      func('safe_percent', [
        [acc(41), op('+'), func('abs', [[acc(3117)]])],
        [acc(31), op('-'), acc(32), op('+'), func('abs', [[acc(3117)]])],
      ]),
    ],
  },
  {
    slug: 'despesas-adm-pct',
    code: 'DA',
    nome: 'Despesas Administrativas (DA)',
    descricao: '46 / (31 - 32 + |3117|)',
    formato_valor: 'percent',
    trend: 'lower',
    show_in_catalog: true,
    show_in_cards: true,
    formula_tokens: [
      func('safe_percent', [
        [acc(46)],
        [acc(31), op('-'), acc(32), op('+'), func('abs', [[acc(3117)]])],
      ]),
    ],
  },
  {
    slug: 'despesas-comerciais-pct',
    code: 'DC',
    nome: 'Despesas Comerciais (DC)',
    descricao: '43 / (31 - 32 + |3117|)',
    formato_valor: 'percent',
    trend: 'lower',
    show_in_catalog: true,
    show_in_cards: true,
    formula_tokens: [
      func('safe_percent', [
        [acc(43)],
        [acc(31), op('-'), acc(32), op('+'), func('abs', [[acc(3117)]])],
      ]),
    ],
  },
  {
    slug: 'despesas-operacionais-pct',
    code: 'DOP',
    nome: 'Despesas Operacionais (DOP)',
    descricao: '(41 + |3117| + 43 + 46 + 44) / [(31 - 32 + |3117|) + 33]',
    formato_valor: 'percent',
    trend: 'lower',
    show_in_catalog: true,
    show_in_cards: true,
    formula_tokens: [
      func('safe_percent', [
        [acc(41), op('+'), func('abs', [[acc(3117)]]), op('+'), acc(43), op('+'), acc(46), op('+'), acc(44)],
        [acc(31), op('-'), acc(32), op('+'), func('abs', [[acc(3117)]]), op('+'), acc(33)],
      ]),
    ],
  },
  {
    slug: 'indice-resultado-financeiro-pct',
    code: 'IRF',
    nome: 'Resultado Financeiro (IRF)',
    descricao: '(35 - 45) / 311121',
    formato_valor: 'percent',
    trend: 'higher',
    show_in_catalog: true,
    show_in_cards: true,
    formula_tokens: [
      func('safe_percent', [
        [acc(35), op('-'), acc(45)],
        [acc(311121)],
      ]),
    ],
  },
  {
    slug: 'despesas-tributarias-pct',
    code: 'DT',
    nome: 'Despesas Tributárias (%)',
    descricao: '47 / 311121',
    formato_valor: 'percent',
    trend: 'lower',
    show_in_catalog: false,
    show_in_cards: false,
    formula_tokens: [
      func('safe_percent', [
        [acc(47)],
        [acc(311121)],
      ]),
    ],
  },
  {
    slug: 'liquidez-corrente',
    code: 'LC',
    nome: 'Liquidez Corrente (LC)',
    descricao: '12 / 21',
    formato_valor: 'decimal',
    trend: 'higher',
    show_in_catalog: true,
    show_in_cards: true,
    formula_tokens: [func('safe_ratio', [[acc(12)], [acc(21)]])],
  },
  {
    slug: 'capital-terceiros-sobre-pl',
    code: 'CT/PL',
    nome: 'Capital de Terceiros / PL (CT/CP)',
    descricao: '(21 + 23) / 25',
    formato_valor: 'decimal',
    trend: 'lower',
    show_in_catalog: true,
    show_in_cards: true,
    formula_tokens: [func('safe_ratio', [[acc(21), op('+'), acc(23)], [acc(25)]])],
  },
  {
    slug: 'pmcr',
    code: 'PPMCR',
    nome: 'Prazo Médio de Contraprestações (PMCR)',
    descricao: '(1231 * 90) / 311121',
    formato_valor: 'days',
    trend: 'lower',
    show_in_catalog: true,
    show_in_cards: true,
    formula_tokens: [func('safe_days', [[acc(1231)], [acc(311121)], [num(90)]])],
  },
  {
    slug: 'pmpe',
    code: 'PPME',
    nome: 'Prazo Médio de Pagamento de Eventos (PMPE)',
    descricao: '(2111 * 90) / 41',
    formato_valor: 'days',
    trend: 'lower',
    show_in_catalog: true,
    show_in_cards: true,
    formula_tokens: [func('safe_days', [[acc(2111)], [acc(41)], [num(90)]])],
  },
  {
    slug: 'cobertura-provisoes',
    code: 'AG/PT',
    nome: 'Cobertura de Provisões Técnicas',
    descricao: '31 / |32|',
    formato_valor: 'decimal',
    trend: 'higher',
    show_in_catalog: false,
    show_in_cards: false,
    formula_tokens: [func('safe_ratio', [[acc(31)], [func('abs', [[acc(32)]])]])],
  },
  {
    slug: 'resultado-operacional-margem-pct',
    code: 'RO',
    nome: 'Resultado Operacional / Contraprestações',
    descricao: '((311 - 32 - 41 + 33 - 43 - 46 - 44) + (35 - 45)) / 311',
    formato_valor: 'percent',
    trend: 'higher',
    show_in_catalog: false,
    show_in_cards: false,
    formula_tokens: [
      func('safe_percent', [
        [
          acc(311),
          op('-'),
          acc(32),
          op('-'),
          acc(41),
          op('+'),
          acc(33),
          op('-'),
          acc(43),
          op('-'),
          acc(46),
          op('-'),
          acc(44),
          op('+'),
          acc(35),
          op('-'),
          acc(45),
        ],
        [acc(311)],
      ]),
    ],
  },
]

async function seed() {
  const pool = new Pool({ connectionString: DATABASE_URL })
  const client = await pool.connect()
  try {
    console.log(`[seed] Conectado em ${DATABASE_URL}`)
    let inserted = 0
    let updated = 0
    for (const metric of baseIndicators) {
      const slug = slugify(metric.slug || metric.id || metric.nome)
      const tokens = metric.formula_tokens
      const result = await client.query(
        `
        INSERT INTO indicadores_custom (
          slug,
          code,
          nome,
          descricao,
          dataset_view,
          formula_tokens,
          formula_display,
          filtros_default,
          serie_config,
          formato_valor,
          trend,
          show_in_catalog,
          show_in_cards,
          system_base,
          published
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15
        )
        ON CONFLICT (slug) DO UPDATE SET
          code = EXCLUDED.code,
          nome = EXCLUDED.nome,
          descricao = EXCLUDED.descricao,
          dataset_view = EXCLUDED.dataset_view,
          formula_tokens = EXCLUDED.formula_tokens,
          formula_display = EXCLUDED.formula_display,
          filtros_default = EXCLUDED.filtros_default,
          serie_config = EXCLUDED.serie_config,
          formato_valor = EXCLUDED.formato_valor,
          trend = EXCLUDED.trend,
          show_in_catalog = EXCLUDED.show_in_catalog,
          show_in_cards = EXCLUDED.show_in_cards,
          system_base = TRUE,
          published = EXCLUDED.published,
          updated_at = NOW()
        RETURNING xmax = 0 AS inserted
        `,
        [
          slug || null,
          metric.code ?? null,
          metric.nome ?? metric.label ?? metric.id ?? 'Indicador sem nome',
          metric.descricao ?? metric.description ?? null,
          DEFAULT_VIEW,
          JSON.stringify(tokens),
          metric.descricao ?? metric.description ?? metric.id ?? slug,
          JSON.stringify({}),
          JSON.stringify({ accountValueColumn: 'vl_saldo_final' }),
          metric.formato_valor ?? metric.format ?? 'percent',
          metric.trend ?? null,
          metric.show_in_catalog !== false,
          !!metric.show_in_cards,
          true,
          true, // base indicators publicados por padrão
        ],
      )
      if (result.rows[0]?.inserted) inserted += 1
      else updated += 1
    }
    console.log(`[seed] Base concluída: ${inserted} inseridos, ${updated} atualizados.`)
  } catch (err) {
    console.error('[seed] Falha ao popular indicadores base', err)
    process.exitCode = 1
  } finally {
    client.release()
    await pool.end()
  }
}

seed()
