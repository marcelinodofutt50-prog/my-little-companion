import { useState } from "react";
import { supportErrorMessage } from "@/lib/support-error";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Loader2, CheckCircle2, Trophy } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { adminResolveThread } from "@/lib/support-resolution.functions";

function YesNo({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-card/40 px-3 py-2">
      <span className="text-sm text-foreground">{label}</span>
      <div className="flex items-center gap-2">
        <span className={`text-xs ${value ? "text-emerald-400" : "text-muted-foreground"}`}>
          {value ? "Sim" : "Não"}
        </span>
        <Switch checked={value} onCheckedChange={onChange} />
      </div>
    </div>
  );
}

export function ResolutionReportDialog({
  threadId,
  open,
  onOpenChange,
  onResolved,
}: {
  threadId: string | null;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onResolved: () => void;
}) {
  const resolveFn = useServerFn(adminResolveThread);
  const [question, setQuestion] = useState("");
  const [solved, setSolved] = useState(true);
  const [becameCustomer, setBecameCustomer] = useState(false);
  const [amount, setAmount] = useState("");
  const [paidAndAttached, setPaidAndAttached] = useState(false);
  const [saving, setSaving] = useState(false);

  const reset = () => {
    setQuestion("");
    setSolved(true);
    setBecameCustomer(false);
    setAmount("");
    setPaidAndAttached(false);
  };

  const submit = async () => {
    if (!threadId) return;
    let amountBought: number | null = null;
    if (becameCustomer && amount.trim()) {
      const n = Number(amount.replace(/\s|R\$/g, "").replace(/\./g, "").replace(",", "."));
      if (!Number.isFinite(n) || n < 0) return toast.error("Valor da compra inválido.");
      amountBought = n;
    }
    setSaving(true);
    try {
      await resolveFn({
        data: {
          threadId,
          question: question.trim(),
          solved,
          becameCustomer,
          amountBought,
          paidAndAttached,
        },
      });
      toast.success("Atendimento resolvido e registrado nas suas conquistas. 🏆");
      reset();
      onOpenChange(false);
      onResolved();
    } catch (e: any) {
      toast.error(supportErrorMessage(e, "Não foi possível resolver o atendimento."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!saving) { if (!v) reset(); onOpenChange(v); } }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Trophy className="h-4 w-4 text-amber-400" /> Ficha de resolução
          </DialogTitle>
          <DialogDescription>
            Preencha para encerrar o atendimento. Isso conta nas suas conquistas.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">
              Qual era a dúvida do cliente?
            </label>
            <Textarea
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Resumo do que o cliente precisava…"
              className="min-h-[72px] resize-none"
              maxLength={500}
            />
          </div>

          <YesNo label="Problema foi solucionado?" value={solved} onChange={setSolved} />
          <YesNo label="Virou novo cliente?" value={becameCustomer} onChange={setBecameCustomer} />

          {becameCustomer && (
            <div className="space-y-3 rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Quanto comprou? (R$)
                </label>
                <Input
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="Ex.: 900,00"
                  className="tabular-nums"
                />
              </div>
              <YesNo
                label="Pedido pago e comprovante anexado?"
                value={paidAndAttached}
                onChange={setPaidAndAttached}
              />
            </div>
          )}

          <Button onClick={submit} disabled={saving} className="w-full gap-2">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
            Resolver e encerrar
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
