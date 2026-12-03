# Publicação na Hostinger

Plano com suporte a aplicações Node.js.

| Item | Valor |
|---|---|
| Tipo | Node.js |
| Versão | Node 22 ou superior |
| Instalação | `npm install` |
| Build | `npm run build` |
| Arquivo de entrada | `server/index.js` |
| Ramo | `main` (cada envio ao ramo publica novamente) |

## Variáveis de ambiente

| Nome | Valor |
|---|---|
| `NODE_ENV` | `production` (obrigatório) |
| `APP_ORIGIN` | endereço do site, ex.: `https://exemplo.hostingersite.com` |
| `DB_CLIENT` | `mysql` |
| `DB_HOST` | `127.0.0.1` |
| `DB_NAME`, `DB_USER`, `DB_PASSWORD` | dados do banco criado no painel |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | primeiro administrador |
| `PIX_KEY` | opcional: a chave Pix e o titular são cadastrados no painel, na aba Pagamentos |

As demais opções estão em `.env.example`. Senhas nunca devem ir para o GitHub.

## Depois de publicar

1. Abra `/api/health`; deve responder `{"ok":true}`.
2. Entre com o administrador e troque a senha. Depois remova `ADMIN_PASSWORD` das variáveis.
3. Confira na aba **Auditoria** se a coluna IP mostra o seu endereço de internet. Se mostrar um endereço do provedor, ajuste `TRUSTED_PROXY_HOPS`.
4. Cadastre os equipamentos e os valores.

## Mudança de domínio

Atualize `APP_ORIGIN` e publique novamente. Sem isso, o servidor recusa os pedidos do novo endereço.
