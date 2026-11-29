import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { triggerSupportAI } from "../support-ai.server";
import { generateText } from "ai";
import { supabaseAdmin } from "../../../src/integrations/supabase/client.server";

// Mock das dependências externas
vi.mock("ai", () => ({
  generateText: vi.fn(),
  tool: vi.fn((config) => config),
  stepCountIs: vi.fn((n) => (steps: any) => steps.length >= n),
}));

vi.mock("../gemini-provider.server", () => ({
  createGeminiProvider: vi.fn(() => ({})),
  withGeminiFallback: vi.fn((run: any) => run({})),
  describeAiError: vi.fn((e: any) => String(e?.message ?? e)),
}));

// Criando o mock do Supabase com todas as funções encadeadas
const mockSupabaseQuery = {
  select: vi.fn().mockReturnThis(),
  insert: vi.fn().mockReturnThis(),
  update: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  neq: vi.fn().mockReturnThis(),
  order: vi.fn().mockReturnThis(),
  limit: vi.fn().mockReturnThis(),
  lt: vi.fn().mockReturnThis(),
  maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
  single: vi.fn().mockResolvedValue({ data: { id: "mock-id" }, error: null }),
  then: vi.fn((onFulfilled) => Promise.resolve({ data: [], error: null }).then(onFulfilled)),
};

vi.mock("../../../src/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: vi.fn(() => mockSupabaseQuery),
    rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
    storage: {
      from: vi.fn(() => ({
        createSignedUrl: vi.fn().mockResolvedValue({ data: { signedUrl: "http://url" }, error: null }),
      })),
    },
  },
}));

vi.mock("../yaarsa.server", () => ({
  decrypt: vi.fn(() => "plain-password"),
  yaarsaExtend: vi.fn().mockResolvedValue({ ok: true }),
  yaarsaSetPassword: vi.fn().mockResolvedValue({ ok: true }),
  persistLog: vi.fn().mockResolvedValue({ ok: true }),
}));

describe("Support AI Proactive Flow", () => {
  const threadId = "00000000-0000-0000-0000-000000000001";
  const userId = "00000000-0000-0000-0000-000000000002";
  const adminId = "00000000-0000-0000-0000-000000000003";

  beforeEach(() => {
    vi.clearAllMocks();
    // Quarta-feira ao meio-dia em Brasília: sem o aviso de fim de semana,
    // os testes medem só a resposta que estão verificando.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-09-16T15:00:00Z"));
    // Reset defaults for maybeSingle/single
    mockSupabaseQuery.maybeSingle.mockResolvedValue({ data: null, error: null });
    mockSupabaseQuery.single.mockResolvedValue({ data: { id: "mock-id" }, error: null });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("should ignore messages without triggers", async () => {
    await triggerSupportAI(threadId, userId, "Olá, tudo bem?");
    expect(generateText).not.toHaveBeenCalled();
  });

  it("pede o PIN de segurança quando o cliente relata problema de login", async () => {
    mockSupabaseQuery.maybeSingle.mockResolvedValue({ data: { user_id: adminId }, error: null });
    await triggerSupportAI(threadId, userId, "Estou com erro ao logar no btmob");
    expect(generateText).not.toHaveBeenCalled();
    const body = mockSupabaseQuery.insert.mock.calls[0][0].body as string;
    expect(body).toContain("PIN de segurança");
  });

  it("should trigger AI for generic license questions", async () => {
    await triggerSupportAI(threadId, userId, "quanto tempo dura minha licenca?");
    expect(generateText).toHaveBeenCalled();

    const callArgs = (generateText as any).mock.calls[0][0];
    expect(callArgs.prompt).toContain("quanto tempo dura minha licenca?");
    expect(callArgs.tools).toHaveProperty("checkCustomerStatus");
    expect(callArgs.tools).toHaveProperty("fixLogin");
    expect(callArgs.tools).toHaveProperty("postAIMessage");
  });

  it("should execute checkCustomerStatus tool correctly", async () => {
    await triggerSupportAI(threadId, userId, "quanto tempo dura minha licenca?");
    const tools = (generateText as any).mock.calls[0][0].tools;
    
    const result = await tools.checkCustomerStatus.execute({});
    expect(supabaseAdmin.from).toHaveBeenCalledWith("licenses");
    expect(supabaseAdmin.from).toHaveBeenCalledWith("orders");
    expect(result).toHaveProperty("licenses");
    expect(result).toHaveProperty("recentOrders");
  });

  it("should execute fixLogin tool and handle successful fix", async () => {
    const mockLicense = {
      id: "lic-1",
      user_id: userId,
      yaarsa_email: "test@test.com",
      yaarsa_password_enc: "encrypted",
      expires_at: new Date().toISOString(),
      panel: "v46",
      yaarsa_username: "user1"
    };

    await triggerSupportAI(threadId, userId, "quanto tempo dura minha licenca?");
    const tools = (generateText as any).mock.calls[0][0].tools;

    // mock da licença logo antes do execute, pra não ser consumido pela
    // guarda de equipe (2 queries no topo de triggerSupportAI).
    mockSupabaseQuery.maybeSingle.mockResolvedValueOnce({ data: mockLicense, error: null });
    const result = await tools.fixLogin.execute({ licenseId: mockLicense.id });
    expect(result).toEqual({ ok: true, message: "Login corrigido com sucesso via Yaarsa API" });
  });

  it("fixLogin recusa licença de outro cliente (anti prompt-injection)", async () => {
    const otherLicense = {
      id: "lic-de-outro",
      user_id: "00000000-0000-0000-0000-00000000dead", // dono diferente do cliente da conversa
      yaarsa_email: "alheio@test.com",
      yaarsa_password_enc: "encrypted",
      expires_at: new Date().toISOString(),
      panel: "v46",
      yaarsa_username: "outro",
    };
    await triggerSupportAI(threadId, userId, "quanto tempo dura minha licenca?");
    const tools = (generateText as any).mock.calls[0][0].tools;

    mockSupabaseQuery.maybeSingle.mockResolvedValueOnce({ data: otherLicense, error: null });
    const result = await tools.fixLogin.execute({ licenseId: otherLicense.id });
    expect(result).toHaveProperty("error");
    expect((result as any).ok).toBeUndefined();
  });

  it("should execute postAIMessage and mark thread as unread", async () => {
    await triggerSupportAI(threadId, userId, "quanto tempo dura minha licenca?");
    const tools = (generateText as any).mock.calls[0][0].tools;

    mockSupabaseQuery.maybeSingle.mockResolvedValueOnce({ data: { user_id: adminId }, error: null });
    await tools.postAIMessage.execute({ body: "Test message" });

    expect(supabaseAdmin.from).toHaveBeenCalledWith("support_messages");
    expect(supabaseAdmin.from).toHaveBeenCalledWith("support_threads");
    expect(mockSupabaseQuery.update).toHaveBeenCalledWith({ unread_by_customer: 1, last_staff_message_at: expect.any(String) });
  });
});


describe("PIX com confirmação", () => {
  const threadId = "00000000-0000-0000-0000-000000000001";
  const userId = "00000000-0000-0000-0000-000000000002";

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-09-16T15:00:00Z")); // quarta-feira
    mockSupabaseQuery.maybeSingle.mockResolvedValue({
      data: { user_id: "00000000-0000-0000-0000-000000000003" },
      error: null,
    });
    mockSupabaseQuery.limit.mockReturnThis();
    mockSupabaseQuery.then.mockImplementation((onFulfilled: any) =>
      Promise.resolve({ data: [], error: null }).then(onFulfilled),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("pede confirmação (sem mandar a chave) quando o checkout falha", async () => {
    await triggerSupportAI(threadId, userId, "não estou conseguindo abrir o checkout para pagar");
    expect(generateText).not.toHaveBeenCalled();
    const body = mockSupabaseQuery.insert.mock.calls[0][0].body as string;
    expect(body).toContain("chave PIX");
    expect(body).not.toContain("bbfccc7e-73d6-4d19-ab8e-ac069ef622a4");
  });

  it("envia a chave só depois do cliente confirmar", async () => {
    mockSupabaseQuery.then.mockImplementationOnce((onFulfilled: any) =>
      Promise.resolve({ data: [{ body: "quer a chave PIX?\n[pix-offer]" }], error: null }).then(onFulfilled),
    );
    await triggerSupportAI(threadId, userId, "sim, pode mandar");
    const body = mockSupabaseQuery.insert.mock.calls[0][0].body as string;
    expect(body).toContain("bbfccc7e-73d6-4d19-ab8e-ac069ef622a4");
    expect(body).toContain("Bruno Gomes");
  });

  it("não menciona PIX em assunto que não é pagamento", async () => {
    await triggerSupportAI(threadId, userId, "bom dia, tudo certo?");
    expect(mockSupabaseQuery.insert).not.toHaveBeenCalled();
  });

  it("no fim de semana avisa do plantão e ainda assim responde o cliente", async () => {
    vi.setSystemTime(new Date("2026-09-13T15:00:00Z")); // domingo
    await triggerSupportAI(threadId, userId, "não estou conseguindo abrir o checkout para pagar");
    const bodies = mockSupabaseQuery.insert.mock.calls.map((c: any) => c[0].body as string);
    expect(bodies.some((b) => b.includes("[[weekend-notice]]"))).toBe(true);
    expect(bodies.some((b) => b.includes("chave PIX"))).toBe(true);
  });
});
