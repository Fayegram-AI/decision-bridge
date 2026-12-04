// Synthetic extraction endpoint and reply shared by the page and its loopback server.
export const endpoint = '/client/v4/accounts/fixture/ai/run/@cf/cloudflare/clairic-flash';
export const input = { state: 'Service 4, materials 5.', fields: { total: { type: 'compute' } } };
export const nativeResult = {
    model: 'clairic-flash',
    answers: { total: { type: 'compute', value: 9 } },
    truncated: false,
    usage: { input_tokens: 2, output_tokens: 1 },
};
