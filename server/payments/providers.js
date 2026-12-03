// Cada forma de pagamento é atendida por um "provedor".
//
// Hoje existe só o provedor "manual": o associado paga por Pix direto na conta da associação,
// envia o comprovante e a diretoria confere. Boleto e cartão já aparecem na estrutura, mas
// ficam desligados até existir um provedor que os atenda.
//
// Para integrar Mercado Pago, Pagar.me, InfinitePay etc., crie um provedor com este formato,
// registre-o em PROVIDERS e aponte o método para ele em METHODS (veja docs/PAGAMENTOS.md):
//   createCharge({ payment, user, reservations, config }) -> { providerRef }
//   parseWebhook(req, rawBody)                              -> { providerRef, status: 'confirmado' | 'recusado' }
// As colunas provider e provider_ref da tabela payments já existem para isso.

export const METHODS = {
  pix: { label: 'Pix', provider: 'manual', enabled: true },
  boleto: { label: 'Boleto', provider: null, enabled: false },
  cartao: { label: 'Cartão', provider: null, enabled: false },
};

export const PROVIDERS = {
  manual: {
    async createCharge() {
      return { providerRef: null };
    },
  },
};

export const publicMethods = () => Object.entries(METHODS).map(([id, m]) => ({ id, label: m.label, enabled: m.enabled }));
