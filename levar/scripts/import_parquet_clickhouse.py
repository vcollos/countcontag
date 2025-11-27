#!/usr/bin/env python3
import argparse
import datetime
import os
import pyarrow.parquet as pq
from clickhouse_connect import create_client


def parse_args():
  parser = argparse.ArgumentParser(description='Importa parquet consolidado para ClickHouse (demonstracoes_contabeis).')
  parser.add_argument('--url', default=os.environ.get('CLICKHOUSE_URL', 'http://localhost:8123'), help='URL ClickHouse (ex: http://host:8123)')
  parser.add_argument('--user', default=os.environ.get('CLICKHOUSE_USER', 'default'), help='Usuário ClickHouse')
  parser.add_argument('--password', default=os.environ.get('CLICKHOUSE_PASSWORD', ''), help='Senha ClickHouse')
  parser.add_argument('--database', default=os.environ.get('CLICKHOUSE_DATABASE', 'ans_dashboard'), help='Database alvo')
  parser.add_argument('--parquet', default='public/data/20251213_contas_ans.parquet', help='Arquivo parquet de origem')
  parser.add_argument('--table', default='demonstracoes_contabeis', help='Tabela de destino')
  return parser.parse_args()


def main():
  args = parse_args()
  # clickhouse-connect usa host/port separados
  parsed = args.url.replace('http://', '').replace('https://', '')
  host, port = (parsed.split(':') + ['8123'])[:2]
  client = create_client(
    host=host,
    port=int(port),
    username=args.user,
    password=args.password,
    database=args.database,
  )
  table = args.table
  parquet_path = args.parquet
  print(f'[import-ch] lendo parquet {parquet_path}')
  table_data = pq.read_table(parquet_path)
  src = table_data.to_pylist()
  print(f'[import-ch] enviando {len(src)} linhas para {table}')
  column_names = [
    'data',
    'reg_ans',
    'cd_conta_contabil',
    'descricao',
    'vl_saldo_inicial',
    'vl_saldo_final',
    'ano',
    'trimestre',
    'operadora',
    'beneficiarios',
    'uniodonto',
    'ativa',
    'modalidade',
    'porte',
    'classe',
    'grupo',
    'subgrupo',
    'classe_normativa',
    'categoria_rn518',
  ]
  records = []
  for row in src:
    unio = row.get('uniodonto')
    ativa = row.get('ativa')
    valor = row.get('valor')
    records.append(
      [
        datetime.date(1970, 1, 1),  # data placeholder
        row.get('reg_ans'),
        row.get('cd_conta_contabil'),
        row.get('descricao'),
        0,  # vl_saldo_inicial
        float(valor) if valor is not None else 0,
        row.get('ano') or 0,
        row.get('trimestre') or 0,
        row.get('operadora'),
        row.get('beneficiarios') or 0,
        1 if unio in (True, 'True', 'true', 1) else 0,
        1 if ativa in (True, 'True', 'true', 1) else 0,
        row.get('modalidade'),
        row.get('porte'),
        row.get('classe'),
        row.get('grupo'),
        row.get('subgrupo'),
        row.get('classe_normativa'),
        row.get('categoria_rn518'),
      ],
    )
  client.insert(table, records, column_names=column_names, settings={'date_time_input_format': 'best_effort'})
  print('[import-ch] ok')


if __name__ == '__main__':
  main()
