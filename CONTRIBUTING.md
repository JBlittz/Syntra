# Contribuindo

## Branches

| Branch   | Papel |
|----------|-------|
| `master` | Branch padrão do repositório. Guarda **apenas as versões de release**. Não é usada para desenvolvimento do dia a dia. |
| `prod`   | Branch onde **sempre** trabalhamos. Todo desenvolvimento, correção e ajuste é feito aqui. |

## Releases

1. O trabalho é feito e commitado em `prod`.
2. Quando uma versão está pronta, `prod` é mesclada em `master`.
3. O commit de release em `master` recebe uma tag de versão (ex.: `v0.1`).

| Versão | Tag    |
|--------|--------|
| 0.1    | `v0.1` |
| 1.0    | `v1.0` |
