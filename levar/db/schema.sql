CREATE SCHEMA IF NOT EXISTS public;

CREATE TABLE IF NOT EXISTS public.demonstracoes_contabeis_staging (
  data TEXT,
  reg_ans TEXT,
  cd_conta_contabil TEXT,
  descricao TEXT,
  vl_saldo_inicial TEXT,
  vl_saldo_final TEXT,
  ano TEXT,
  trimestre TEXT,
  arquivo_origem TEXT,
  operadora TEXT,
  periodo TEXT,
  beneficiarios TEXT,
  uniodonto TEXT,
  ativa TEXT,
  modalidade TEXT
);

CREATE TABLE IF NOT EXISTS public.demonstracoes_contabeis (
  id BIGSERIAL PRIMARY KEY,
  data DATE,
  reg_ans BIGINT,
  cd_conta_contabil TEXT NOT NULL,
  descricao TEXT,
  vl_saldo_inicial NUMERIC(20,4),
  vl_saldo_final NUMERIC(20,4),
  ano SMALLINT NOT NULL,
  trimestre SMALLINT NOT NULL,
  arquivo_origem TEXT,
  operadora TEXT,
  periodo DATE,
  beneficiarios INTEGER,
  uniodonto BOOLEAN,
  ativa BOOLEAN,
  modalidade TEXT,
  porte TEXT,
  classe TEXT,
  grupo TEXT,
  subgrupo TEXT,
  classe_normativa TEXT,
  categoria_rn518 TEXT
);

CREATE INDEX IF NOT EXISTS idx_dc_reg_periodo
  ON public.demonstracoes_contabeis (reg_ans, ano, trimestre);

CREATE INDEX IF NOT EXISTS idx_dc_conta
  ON public.demonstracoes_contabeis (cd_conta_contabil);

CREATE TABLE IF NOT EXISTS public.plano_de_contas (
  codigo TEXT PRIMARY KEY,
  nome TEXT,
  variacao_liquida TEXT,
  saldo TEXT,
  resultado_balanco TEXT,
  natureza_grupo TEXT,
  categoria_conta TEXT,
  subcategoria_conta TEXT,
  tipo_conta TEXT,
  somatorio TEXT,
  tipo_registro TEXT,
  grupo_negocio TEXT,
  grupo_produto TEXT,
  codigo_tipo_custo TEXT,
  modelo_diferimento_padrao TEXT
);

CREATE TABLE IF NOT EXISTS public.operadoras_metadata (
  reg_ans BIGINT PRIMARY KEY,
  nome TEXT,
  porte TEXT
);

-- Indicadores customizados criados via área administrativa.
-- A fórmula é armazenada como lista de tokens validados no backend,
-- nunca como SQL livre digitado pelo usuário.
CREATE TABLE IF NOT EXISTS public.indicadores_custom (
  id BIGSERIAL PRIMARY KEY,
  slug TEXT UNIQUE,
  code TEXT,
  nome TEXT NOT NULL,
  descricao TEXT,
  dataset_view TEXT DEFAULT 'indicadores_metricas',
  formula_tokens JSONB NOT NULL DEFAULT '[]'::jsonb,
  formula_display TEXT,
  filtros_default JSONB NOT NULL DEFAULT '{}'::jsonb,
  serie_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  formato_valor TEXT DEFAULT 'percentual', -- ex: percent, decimal, days, currency
  trend TEXT, -- higher | lower
  show_in_catalog BOOLEAN NOT NULL DEFAULT TRUE,
  show_in_cards BOOLEAN NOT NULL DEFAULT FALSE,
  system_base BOOLEAN NOT NULL DEFAULT FALSE,
  published BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE VIEW public.indicadores_custom_catalog AS
SELECT
  id,
  slug,
  nome,
  descricao,
  dataset_view,
  formato_valor,
  published,
  created_at,
  updated_at
FROM public.indicadores_custom;

-- Gráficos customizados: salvam layout e séries pré-configuradas.
CREATE TABLE IF NOT EXISTS public.charts_custom (
  id BIGSERIAL PRIMARY KEY,
  slug TEXT UNIQUE,
  titulo TEXT NOT NULL,
  subtitulo TEXT,
  tipo TEXT NOT NULL DEFAULT 'line', -- line | bar | combo
  col_span SMALLINT NOT NULL DEFAULT 1, -- 1 ou 2 colunas no grid
  layout_order INTEGER NOT NULL DEFAULT 0,
  series JSONB NOT NULL DEFAULT '[]'::jsonb, -- [{indicatorId, label, color, axis, viz}]
  filtros JSONB NOT NULL DEFAULT '{}'::jsonb, -- reservado para uso futuro
  published BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- Dimensões e fato de indicadores (modelo escalável em linhas)
CREATE TABLE IF NOT EXISTS public.dim_operadora (
  operadora_id BIGSERIAL PRIMARY KEY,
  reg_ans BIGINT UNIQUE NOT NULL,
  nome TEXT,
  modalidade TEXT,
  porte TEXT,
  uniodonto BOOLEAN,
  ativa BOOLEAN,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.dim_tempo (
  tempo_id BIGSERIAL PRIMARY KEY,
  ano SMALLINT NOT NULL,
  trimestre SMALLINT NOT NULL,
  periodo_label TEXT,
  periodo_id INTEGER,
  UNIQUE (ano, trimestre)
);

CREATE INDEX IF NOT EXISTS idx_dim_tempo_periodo_id ON public.dim_tempo (periodo_id);

CREATE TABLE IF NOT EXISTS public.dim_indicador (
  indicador_id BIGSERIAL PRIMARY KEY,
  codigo TEXT UNIQUE NOT NULL,
  nome TEXT,
  unidade TEXT,
  categoria TEXT,
  ativo BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.indicador_regra (
  regra_id BIGSERIAL PRIMARY KEY,
  indicador_id BIGINT NOT NULL REFERENCES public.dim_indicador(indicador_id) ON DELETE CASCADE,
  versao_regra INTEGER NOT NULL,
  expressao_sql TEXT NOT NULL,
  valido_desde DATE DEFAULT CURRENT_DATE,
  valido_ate DATE,
  publicado BOOLEAN NOT NULL DEFAULT TRUE,
  criado_em TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  criado_por TEXT,
  UNIQUE (indicador_id, versao_regra)
);

CREATE TABLE IF NOT EXISTS public.fact_indicador_valor (
  indicador_valor_id BIGSERIAL PRIMARY KEY,
  indicador_id BIGINT NOT NULL REFERENCES public.dim_indicador(indicador_id) ON DELETE CASCADE,
  operadora_id BIGINT NOT NULL REFERENCES public.dim_operadora(operadora_id) ON DELETE CASCADE,
  tempo_id BIGINT NOT NULL REFERENCES public.dim_tempo(tempo_id) ON DELETE CASCADE,
  valor NUMERIC(18,6),
  versao_regra INTEGER NOT NULL,
  calculado_em TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  fonte TEXT,
  UNIQUE (indicador_id, operadora_id, tempo_id, versao_regra)
);

CREATE INDEX IF NOT EXISTS idx_fact_indicador_operadora_tempo
  ON public.fact_indicador_valor (operadora_id, tempo_id);

CREATE INDEX IF NOT EXISTS idx_fact_indicador_tempo
  ON public.fact_indicador_valor (indicador_id, tempo_id);
