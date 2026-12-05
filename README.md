# Gestor de Clientes

Controle de clientes IPTV: pagamentos por mês, lucro dos pagantes, cobrança pelo WhatsApp, apps/MAC/device key e controle de linhas.

Node.js + PostgreSQL. As tabelas são criadas sozinhas na primeira execução.

## Variáveis de ambiente

| Variável | Para quê |
|---|---|
| `DATABASE_URL` | Conexão PostgreSQL (`postgres://usuario:senha@host:5432/banco`) |
| `ADMIN_USER` | Usuário de acesso ao gestor |
| `ADMIN_PASSWORD` | Senha de acesso ao gestor |
| `SESSION_SECRET` | Texto aleatório longo para assinar o login |
| `PORT` | Porta (padrão 3000) |

## Rodar

```
npm install
npm start
```

Em produção roda pelo `Dockerfile` (Coolify).
