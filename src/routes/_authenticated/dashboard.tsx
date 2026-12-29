import { createFileRoute } from '@tanstack/react-router'
import { Clock, Copy, LifeBuoy, Sparkles, Activity, Server, Ticket, Download, KeyRound, PackageOpen, Inbox, ExternalLink, Eye, EyeOff, Video, RefreshCw, Users, Store, Gift, ArrowRight, ChevronDown, Trash2, AlertTriangle, Receipt } from 'lucide-react'
import { cn } from '@/lib/utils'
import { ReferralsWidget } from "@/components/ReferralsWidget";
import { HelpCenterWidget } from "@/components/HelpCenterWidget";
import { QuickHelpStrip } from "@/components/QuickHelpStrip";
import { SiteUpdatesSection } from "@/components/SiteUpdatesSection";
import { SupportFloatingWidget } from "@/components/SupportFloatingWidget";
import { PromotionsWidget } from "@/components/PromotionsWidget";
import { StaffDeskCard } from "@/components/staff/StaffDeskCard";
import { OrderHistory } from "@/components/OrderHistory";


import { useTheme } from '@/lib/theme'
import { Button } from '@/components/ui/button'
import { Link } from '@tanstack/react-router'
import { toast } from 'sonner'
import { useState, useEffect, useRef } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { SidebarProvider, SidebarInset, SidebarTrigger } from '@/components/ui/sidebar'
import { AppSidebar } from '@/components/AppSidebar'
import { SecurityWelcomeDialog } from '@/components/SecurityWelcomeDialog'
import { WhatsappGroupDialog } from '@/components/WhatsappGroupDialog'
import { TutorialHintDialog } from '@/components/TutorialHintDialog'
import { InAppNotifications } from '@/components/InAppNotifications'
import { AnnouncementsSection } from '@/components/AnnouncementsSection'
import { EmptyState } from '@/components/EmptyState'
import { SupportDiagnosticButton } from '@/components/SupportDiagnosticButton'
import { OnboardingChecklist } from '@/components/OnboardingChecklist'
import { TrialActivationCard } from '@/components/TrialActivationCard'
import { WelcomeProfileDialog } from '@/components/WelcomeProfileDialog'
import { useQuery } from '@tanstack/react-query'
import { TrialEndedReferralOffer } from '@/components/TrialEndedReferralOffer'
import { SupporterCard } from '@/components/SupporterCard'
import { supabase } from '@/integrations/supabase/client'
import { Card, CardContent } from '@/components/ui/card'
import { useI18n } from '@/lib/i18n'
import { listMyUpdates, getUpdateDownloadUrl } from '@/lib/updates.functions'
import { listMyLicenses, syncAllMyLicenses } from '@/lib/license.functions'
import { getMyIdentity } from '@/lib/identity.functions'
import { triggerDownload, downloadParts, friendlyDownloadError } from '@/lib/download'
const shadowMark = "/assets/shadow-logo-compact.png";
import { downloadsForTier, tierFromPlanSlug, type VersionTier } from '@/lib/plans'
import { useServerNow } from '@/hooks/use-server-now'
import { licenseExpiryState } from '@/lib/expiry'
import { LicenseCountdown } from '@/components/LicenseCountdown'
import { ExpiryAlertBanner } from '@/components/ExpiryAlertBanner'
import { LicensePauseControls } from '@/components/LicensePauseControls'
import { LicenseAccessTools } from '@/components/LicenseAccessTools'
import { RedeemCodeCard } from '@/components/RedeemCodeCard'
import { TrainingNudge } from '@/components/TrainingNudge'

import { planLabel } from '@/lib/license-display'
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { removeMyInactiveLicense, setMyLicenseHidden, isDeadLicense } from '@/lib/license-archive.functions'
import { SOCIAL_LINKS } from '@/components/SocialLinks'

// +1 hora pelo Telegram: só liga quando o robô do grupo estiver conectado e
// conferindo a participação. Até lá, nada de prometer tempo extra.
const TELEGRAM_BONUS_LIVE = false
import { reconcileMyRecentOrders } from '@/lib/checkout.functions'
import { registerMyDevice } from '@/lib/device.functions'
import { getDeviceSignature } from '@/lib/device-signature'

export const Route = createFileRoute('/_authenticated/dashboard')({
  head: () => ({
    meta: [
      { title: 'Dashboard — Shadow' },
      { name: 'description', content: 'Painel do cliente Shadow para gerenciar licenças, acessos e suporte.' },
      { property: 'og:title', content: 'Dashboard — Shadow' },
      { property: 'og:description', content: 'Gerencie suas licenças, acessos e suporte Shadow.' },
      { property: 'og:type', content: 'website' },
      { name: 'twitter:card', content: 'summary' },
    ],
  }),
  component: DashboardPage,
})

function DashboardPage() {
  const { trial: trialParam } = Route.useSearch() as any;
  const { t } = useI18n()

  // Antifraude passiva: registra a assinatura do aparelho assim que o cliente
  // entra no painel, muito antes de tentar resgatar qualquer benefício.
  const registerDevice = useServerFn(registerMyDevice)
  useEffect(() => {
    void registerDevice({ data: getDeviceSignature() }).catch(() => {})
  }, [registerDevice])

  const { resolved } = useTheme()
  const [tutorialOpen, setTutorialOpen] = useState(false)
  const [user, setUser] = useState<any>(undefined)
  const [downloadingId, setDownloadingId] = useState<string | null>(null)
  const [trialActivatedFor, setTrialActivatedFor] = useState<string | null>(null)
  const serverNow = useServerNow()
  const [revealed, setRevealed] = useState<Record<string, boolean>>({})
  // Auto-oculta credenciais reveladas após 30s (shoulder-surfing).
  useEffect(() => {
    const openIds = Object.entries(revealed).filter(([, v]) => v).map(([k]) => k)
    if (openIds.length === 0) return
    const t = setTimeout(() => {
      setRevealed((prev) => {
        const next = { ...prev }
        for (const id of openIds) next[id] = false
        return next
      })
    }, 30000)
    return () => clearTimeout(t)
  }, [revealed])

  const listUpdates = useServerFn(listMyUpdates)
  const getDownload = useServerFn(getUpdateDownloadUrl)
  const fetchMyLicenses = useServerFn(listMyLicenses)
  const reconcileOrders = useServerFn(reconcileMyRecentOrders)
  const syncLicensesFn = useServerFn(syncAllMyLicenses)
  const [syncing, setSyncing] = useState(false)



  useEffect(() => {
    let mounted = true
    let authEventReceived = false
    supabase.auth.getSession().then(({ data }: any) => {
      if (mounted && !authEventReceived) setUser(data.session?.user ?? null)
    })
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      authEventReceived = true
      if (mounted) setUser(session?.user ?? null)
    })
    return () => {
      mounted = false
      listener.subscription.unsubscribe()
    }
  }, [])

  const { data: profile } = useQuery({
    queryKey: ['profile', user?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', user?.id)
        .single()
      if (error) throw error
      return data
    },
    enabled: !!user?.id
  })

  const {
    data: licenses,
    isPending: licensesLoading,
    error: licensesError,
    refetch: refetchLicenses,
  } = useQuery({
    queryKey: ['licenses', user?.id],
    queryFn: async () => {
      try {
        // Reconciliação NÃO fica no caminho crítico: as licenças aparecem na hora.
        // O reconcile roda uma vez, em separado (efeito abaixo), e só então dá
        // refetch. Antes ele bloqueava a lista em todo foco de janela e a cada 60s.
        const result = await fetchMyLicenses()
        return result ?? []
      } catch (err: any) {
        console.error("fetchMyLicenses failed, falling back to direct supabase read", err)
        
        // Se o erro for de tabela inexistente, o dashboard deve saber para mostrar o alerta
        const isTableMissing = err?.message?.includes("relation \"public.tutorials\" does not exist") || 
                              err?.message?.includes("public.tutorials' in the schema cache")
        
        const { data, error } = await supabase
          .from('licenses')
          .select('*')
          .eq('user_id', user?.id)
          .order('created_at', { ascending: false })
          
        if (error) {
          // Se a tabela licenses também falhar (problema crítico de DB), propaga
          throw error
        }
        
        // Anexa info de erro de schema se detectado em fetchMyLicenses (que pode ler várias tabelas)
        if (isTableMissing) {
          (data as any)._schemaError = "public.tutorials"
        }
        
        return data ?? []
      }
    },
    enabled: !!user?.id,
    retry: 2,
    retryDelay: (attempt) => Math.min(1000 * (attempt + 1), 2000),
    staleTime: 5000,
    gcTime: 60_000,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  })

  // Licenças ao vivo: troca de senha, renovação e resgate de código aparecem
  // na hora, sem precisar de F5.
  useEffect(() => {
    if (!user?.id) return
    const channel = supabase
      .channel(`licenses-live-${user.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'licenses', filter: `user_id=eq.${user.id}` },
        () => { void refetchLicenses() },
      )
      .subscribe()
    return () => { void supabase.removeChannel(channel) }
  }, [user?.id, refetchLicenses])

  // Reconciliação de pedidos pagos: roda UMA vez por carga, fora do caminho
  // crítico da lista. Se converter um pedido recém-pago em licença, atualiza a
  // lista logo em seguida. Não bloqueia o primeiro render do dashboard.
  const reconciledRef = useRef(false)
  useEffect(() => {
    if (!user?.id || reconciledRef.current) return
    reconciledRef.current = true
    reconcileOrders()
      .then(() => { void refetchLicenses() })
      .catch(() => { /* pagamento é opcional/externo; nunca trava o dashboard */ })
  }, [user?.id, reconcileOrders, refetchLicenses])




  const {
    data: updates = [],
    isPending: updatesLoading,
    error: updatesError,
    refetch: refetchUpdates,
  } = useQuery({
    queryKey: ['my-updates', user?.id],
    queryFn: async () => (await listUpdates()) ?? [],
    enabled: !!user?.id,
    retry: 1,
  })


  // Identidade oficial do Shadow Pass (apelido + foto). Nunca mostramos o e-mail
  // como nome quando o operador já configurou o Pass.
  const identityFn = useServerFn(getMyIdentity)
  const { data: shadowIdentity } = useQuery({
    queryKey: ['my-identity', user?.id],
    queryFn: () => identityFn({}),
    enabled: !!user?.id,
    staleTime: 60_000,
  })
  const profileMeta = (profile as any)?.metadata || {}
  const displayName =
    shadowIdentity?.nickname ||
    profileMeta.nickname ||
    profile?.display_name ||
    profile?.full_name ||
    user?.email?.split('@')[0]
  const displayAvatar = shadowIdentity?.avatar || profileMeta.avatar_url || (profile as any)?.avatar_url || null
  const email = user?.email || ''

  const handleSync = async () => {
    // Exibição explicativa do que o botão faz
    toast.info("Iniciando Verificação Tática: O sistema irá forçar a sincronização de credenciais e datas com os nós globais, corrigindo bloqueios de login e expirações indevidas.", {
      duration: 5000,
    })

    setSyncing(true)
    try {
      const result = await syncLicensesFn()
      if (result.ok) {
        toast.success(result.message || `Integridade restaurada! ${result.synced} licença(s) foram confirmadas.`)
      } else {
        const firstFailure = result.details?.find((item: any) => item.status === 'failed')?.message
        toast.error(result.message || "Não foi possível confirmar todas as licenças.", {
          description: firstFailure || "Tente novamente ou contate o suporte.",
          duration: 9000,
        })
      }
      void refetchLicenses()
    } catch (err: any) {
      toast.error("Falha na sincronização automática.", {
        description: err?.message || "Tente novamente ou contate o suporte.",
        duration: 9000,
      })
    } finally {
      setSyncing(false)
    }
  }
  
  const isLicenseActive = (license: any) => {
    const s = licenseExpiryState(license, serverNow)
    return s.active || s.paused
  }
  const activeLicense = licenses?.find((l: any) => licenseExpiryState(l, serverNow).active)
  const accountAge = serverNow - Date.parse(user?.created_at ?? profile?.created_at ?? '')
  const trialCandidate = Boolean(user?.id && accountAge >= 0 && accountAge <= 24 * 60 * 60 * 1000 &&
    !licensesLoading && !licensesError && !activeLicense && licenses?.every((license: any) => !license.is_trial))
  const trialHistory = useQuery({
    queryKey: ['dashboard-trial-used', user?.id],
    enabled: trialCandidate,
    queryFn: async () => {
      const { data, error } = await supabase.from('trials').select('user_id').eq('user_id', user.id).limit(1)
      if (error) throw error
      return data.length > 0
    },
  })
  const showTrialCard = trialCandidate && trialHistory.isSuccess && trialHistory.data === false &&
    !trialHistory.isFetching && trialActivatedFor !== user?.id
  const pausedLicense = licenses?.find((l: any) => licenseExpiryState(l, serverNow).paused)
  const currentLicense = activeLicense || pausedLicense
  const expiry = currentLicense ? licenseExpiryState(currentLicense, serverNow) : null

  // Resumo de licenças em tela única: todas as licenças aparecem em lista
  // (ativas primeiro) e cada linha expande os detalhes embaixo dela.
  // Logins mortos removidos pelo cliente ficam escondidos (nada é apagado).
  const hideFn = useServerFn(setMyLicenseHidden)
  const removeFn = useServerFn(removeMyInactiveLicense)
  const removalPending = useRef(false)
  const [removing, setRemoving] = useState(false)
  const [removalError, setRemovalError] = useState<string | null>(null)
  const [removal, setRemoval] = useState<{ id: string; ownerId: string; label: string; email: string | null } | null>(null)
  const selectedRemoval = removal?.ownerId === user?.id ? removal : null
  const [openLicenseIds, setOpenLicenseIds] = useState<Record<string, boolean>>({})
  const [showHidden, setShowHidden] = useState(false)
  const [hidingId, setHidingId] = useState<string | null>(null)
  const allLicenses = ((licenses ?? []) as any[])
  const dashboardLicenses = allLicenses.filter((license) => !license.removed_from_dashboard_at || isLicenseActive(license))
  const hiddenCount = dashboardLicenses.filter((l) => l.hidden_by_user_at).length
  const licenseRank = (l: any) => {
    const s = licenseExpiryState(l, serverNow)
    return s.active ? 0 : s.paused ? 1 : 2
  }
  const visibleLicenses = dashboardLicenses
    .filter((l) => showHidden || !l.hidden_by_user_at)
    .sort((a, b) => licenseRank(a) - licenseRank(b))
  // Uma única licença visível já abre expandida; com várias, tudo começa
  // recolhido para o resumo caber numa tela só.
  const customerLicenses = visibleLicenses.filter((license) => !license.hidden_by_user_at)
  const usableLicenses = customerLicenses.filter(isLicenseActive)
  const shortcutLicense = usableLicenses.length === 1
    ? usableLicenses[0]
    : customerLicenses.length === 1 ? customerLicenses[0] : undefined

  const isLicenseOpen = (id: string) => openLicenseIds[id] ?? visibleLicenses.length === 1
  const toggleLicenseOpen = (id: string) =>
    setOpenLicenseIds((prev) => ({ ...prev, [id]: !(prev[id] ?? visibleLicenses.length === 1) }))
  const toggleHidden = async (license: any, hidden: boolean) => {
    setHidingId(license.id)
    try {
      const res: any = await hideFn({ data: { licenseId: license.id, hidden } })
      if (!res?.ok) throw new Error(res?.error ?? 'Não foi possível atualizar.')
      toast.success(hidden ? 'Login removido do painel.' : 'Login voltou para o painel.')
      void refetchLicenses()
    } catch (e: any) {
      toast.error(e?.message ?? 'Não foi possível atualizar.')
    } finally {
      setHidingId(null)
    }
  }
  
  const confirmRemoval = async () => {
    if (!selectedRemoval || removalPending.current) return
    removalPending.current = true
    setRemoving(true)
    setRemovalError(null)
    try {
      const result = await removeFn({ data: { licenseId: selectedRemoval.id } })
      if (!result.ok) {
        setRemovalError(result.error)
        return
      }
      setRemoval(null)
      toast.success('Licença removida do painel.')
      void refetchLicenses()
    } catch {
      setRemovalError('Não foi possível remover a licença. Tente novamente.')
    } finally {
      removalPending.current = false
      setRemoving(false)
    }
  }

  // Sempre resolve um tier válido: version_tier -> plan_slug -> mensal (padrão),
  // garantindo que os downloads apareçam em todo recarregamento.
  const downloadsForLicense = (license: any) => {
    const tier = (license?.version_tier as VersionTier | null) ?? tierFromPlanSlug(license?.plan_slug)
    const files = downloadsForTier(tier)
    return files.length > 0 ? files : downloadsForTier('monthly_457')
  }
  const fallbackDownloads = currentLicense ? downloadsForLicense(currentLicense) : []
  const primary = activeLicense?.yaarsa_email || ''
  const daysLeft = expiry?.daysLeft ?? null
  const showPlanAction = !licensesLoading && !licensesError && !expiry?.paused && (
    !expiry?.active || (expiry.severity !== null && daysLeft !== null)
  )

  let accessTitle = 'Nenhuma licença ativa'
  let accessDetail = 'Veja os planos disponíveis para acessar sua conta.'
  let planActionLabel = allLicenses.length > 0 ? 'Ver opções de acesso' : 'Ver planos'

  if (licensesLoading || user === undefined) {
    accessTitle = 'Carregando licenças'
    accessDetail = 'Estamos consultando o status do seu acesso.'
  } else if (licensesError) {
    accessTitle = 'Não foi possível consultar suas licenças'
    accessDetail = 'Tente atualizar a consulta.'
  } else if (expiry?.paused) {
    accessTitle = 'Licença pausada'
    accessDetail = 'Abra os detalhes da licença para retomar o acesso.'
  } else if (expiry?.serverOverdue && currentLicense) {
    // Mensalidade do servidor vencida: a licença pode ser válida (vitalício),
    // mas o acesso no painel está cortado. Mostra na hora, sem esperar o cron.
    accessTitle = planLabel(currentLicense.plan_slug, currentLicense.is_trial)
    accessDetail = 'Mensalidade do servidor vencida — o acesso no BTmob está cortado. Renove o servidor para voltar.'
  } else if (expiry?.active && currentLicense) {
    accessTitle = planLabel(currentLicense.plan_slug, currentLicense.is_trial)
    if (daysLeft === null) {
      accessDetail = 'Acesso ativo'
    } else if (daysLeft <= 0) {
      accessDetail = 'Prazo da licença atingido'
    } else if (daysLeft === 1) {
      accessDetail = '1 dia restante de licença'
    } else {
      accessDetail = daysLeft + ' dias restantes de licença'
    }
    planActionLabel = expiry.kind === 'trial' ? 'Ver planos após o teste' : 'Renovar licença'
  }

  const handleTrialActivated = () => {
    setTrialActivatedFor(user?.id ?? null)
    void refetchLicenses()
  }

  const copyPrimary = async () => {
    if (!primary) return
    try {
      await navigator.clipboard.writeText(primary)
      toast.success(t("dash.copied" as any) || "Copiado!")
    } catch {
      toast.error('Não foi possível copiar o e-mail da licença.')
    }
  }

  const downloadUpdate = async (id: string) => {
    setDownloadingId(id)
    try {
      const file = await getDownload({ data: { id } })
      // Link externo: abre direto na origem, sem baixar e remontar por aqui.
      if ((file as any).external) {
        window.open(file.url, '_blank', 'noopener,noreferrer')
        return
      }
      await downloadParts((file as any).urls?.length ? (file as any).urls : [file.url], file.filename)
    } catch (error) {
      toast.error(friendlyDownloadError(error))
    } finally {
      setDownloadingId(null)
    }
  }

  return (
    <SidebarProvider>
      <div className="flex min-h-screen w-full bg-background overflow-x-hidden">
        <AppSidebar />
        <SidebarInset>
          <main className="flex-1 p-4 md:p-8 pt-6 relative client-enterprise">
            <div className="dash-stagger mx-auto max-w-7xl space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-700">
              <div className="sticky top-2 z-40 flex items-center gap-2 md:hidden">
                <SidebarTrigger className="h-10 w-10 shrink-0 rounded-md border border-primary/30 bg-card/90 shadow-lg backdrop-blur-md [&_svg]:h-5 [&_svg]:w-5" aria-label="Abrir menu" />
                <span className="rounded-md border border-border/60 bg-card/90 px-3 py-2 font-mono text-[10px] uppercase tracking-widest text-muted-foreground backdrop-blur-md">Menu</span>
              </div>
              <StaffDeskCard />
              <SupporterCard userId={(profile as any)?.id ?? null} />
              {!licensesLoading && !activeLicense && (() => {
                const endedTrial = (licenses ?? []).find((l: any) => l.is_trial)
                return endedTrial ? (
                  <TrialEndedReferralOffer trialId={endedTrial.id} referralCode={(profile as any)?.referral_code ?? null} />
                ) : null
              })()}
              {showTrialCard && trialParam === 'true' && (
                <TrialActivationCard key={user?.id} onDone={handleTrialActivated} onRefresh={() => void refetchLicenses()} />
              )}

              <section className="enterprise-surface relative overflow-hidden border-primary/20 p-5 shadow-[0_22px_70px_-48px_var(--primary)] md:p-6">
                <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/70 to-transparent" />
                <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(280px,360px)] lg:items-stretch">
                  <div className="flex items-center gap-5">
                    <div className="rounded-full border border-primary/20 bg-background/70 p-2 shadow-sm">
                      {displayAvatar ? (
                        <img src={displayAvatar} alt={displayName || 'Shadow Pass'} width={72} height={72} className="h-14 w-14 rounded-full object-cover md:h-16 md:w-16 ring-1 ring-primary/40" />
                      ) : (
                        <img src={shadowMark} alt="Shadow" width={72} height={72} className="h-14 w-14 object-contain md:h-16 md:w-16 drop-shadow-[0_0_8px_rgba(201,168,76,0.6)] brightness-110 dark:brightness-125 light:mix-blend-multiply" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="mb-1 flex flex-wrap items-center gap-2 font-mono text-[9px] uppercase text-muted-foreground">
                        Painel do cliente
                      </div>
                      <h1 className="truncate text-3xl font-bold text-foreground md:text-4xl">{displayName}</h1>
                      <div className="mt-2 flex items-center gap-4 font-mono text-[10px] text-muted-foreground">
                        <InAppNotifications />
                      </div>
                    </div>
                  </div>
                  <div className="min-w-0 rounded-xl border border-primary/25 bg-primary/5 p-4">
                    <p className="flex items-center gap-2 text-xs font-semibold text-primary">
                      <KeyRound aria-hidden="true" className="h-4 w-4" />
                      Comece por aqui
                    </p>
                    <h2 className="mt-2 text-lg font-bold text-foreground">{accessTitle}</h2>
                    <p className="mt-1 text-sm text-muted-foreground">{accessDetail}</p>
                    <div className="mt-4 flex flex-wrap gap-2">
                      {licensesLoading || user === undefined ? null : licensesError ? (
                        <Button size="sm" onClick={() => void refetchLicenses()}>Tentar novamente</Button>
                      ) : customerLicenses.length > 0 ? (
                        <Button size="sm" asChild>
                          <a
                            href={shortcutLicense ? `#licenca-${shortcutLicense.id}` : '#minhas-licencas'}
                            onClick={(event) => {
                              if (shortcutLicense && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
                                setOpenLicenseIds((prev) => ({ ...prev, [shortcutLicense.id]: true }))
                              }
                            }}
                          >
                            {shortcutLicense ? 'Ver minha licença' : 'Ver minhas licenças'}
                            <ArrowRight aria-hidden="true" className="h-4 w-4" />
                          </a>
                        </Button>
                      ) : (
                        <Button size="sm" asChild><Link to="/planos">Ver planos</Link></Button>
                      )}
                      {showPlanAction && customerLicenses.length > 0 && (
                        expiry?.kind === 'trial' ? (
                          <Button size="sm" asChild className="bg-primary text-primary-foreground hover:bg-primary/90">
                            <Link to="/planos"><Sparkles aria-hidden="true" className="mr-1.5 h-4 w-4" /> Virar cliente</Link>
                          </Button>
                        ) : (
                          <Button size="sm" variant="outline" asChild><Link to="/planos">{planActionLabel}</Link></Button>
                        )
                      )}
                      <Button size="sm" variant="ghost" asChild>
                        <Link to="/suporte" search={{}}>Preciso de ajuda</Link>
                      </Button>
                    </div>
                  </div>
                </div>
                {trialActivatedFor && trialActivatedFor === user?.id && (
                  <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/25 bg-primary/5 p-4">
                    <div role="status">
                      <p className="text-sm font-semibold text-foreground">Teste grátis ativado</p>
                      <p className="mt-1 text-sm text-muted-foreground">
                        Ficou com dúvidas? Em Minhas licenças, abra o seu teste para ver os dados de acesso e o prazo.
                      </p>
                    </div>
                    <Button size="sm" variant="outline" asChild>
                      <Link to="/suporte" search={{}}>Ajuda com o primeiro acesso</Link>
                    </Button>
                  </div>
                )}
                <div className="mt-5 grid gap-px overflow-hidden rounded-md border border-border/50 bg-border/50 sm:grid-cols-2 lg:grid-cols-3">
                  <div className="space-y-2 bg-card/80 p-3">
                    <p className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground/70">Minha conta</p>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="outline" onClick={copyPrimary} disabled={!primary} className="font-mono text-[10px] uppercase"><Copy className="mr-1.5 h-3.5 w-3.5" /> Copiar e-mail da licença</Button>
                      {!showPlanAction && (
                        <Button size="sm" variant="outline" asChild><Link to="/planos">Ver planos</Link></Button>
                      )}
                    </div>
                  </div>
                  <div className="space-y-2 bg-card/80 p-3">
                    <p className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground/70">Ferramentas</p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={handleSync}
                        disabled={syncing}
                        className="font-mono text-[10px] uppercase"
                      >
                        <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${syncing ? "animate-spin text-primary" : ""}`} />
                        {syncing ? "Sincronizando..." : "Sincronizar acesso"}
                      </Button>
                    </div>
                  </div>
                  <div className="space-y-2 bg-card/80 p-3">
                    <p className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground/70">Aprendizado e ajuda</p>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="outline" onClick={() => setTutorialOpen(true)} className="font-mono text-[10px] uppercase"><Sparkles className="mr-1.5 h-3.5 w-3.5" /> Tutorial</Button>
                      <Link to="/tutoriais"><Button size="sm" variant="outline" className="font-mono text-[10px] uppercase text-primary border-primary/30 hover:bg-primary/5"><Video className="mr-1.5 h-3.5 w-3.5" /> Hub de Vídeos</Button></Link>
                      <Link to="/suporte" search={{}}><Button size="sm" variant="outline" className="font-mono text-[10px] uppercase"><LifeBuoy className="mr-1.5 h-3.5 w-3.5" /> Suporte</Button></Link>
                    </div>
                  </div>
                </div>
              </section>

              <ExpiryAlertBanner licenses={licenses} serverNow={serverNow} />

              {(licenses as any)?._schemaError === "public.tutorials" && (
                <Card className="border-amber-500/30 bg-amber-500/5 backdrop-blur-sm border-2">
                  <CardContent className="p-4 flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3">
                      <div className="bg-amber-500/20 p-2 rounded-full">
                        <AlertTriangle className="h-5 w-5 text-amber-500" />
                      </div>
                      <div>
                        <h4 className="text-xs font-bold text-amber-600 dark:text-amber-400">Alguns conteúdos podem demorar</h4>
                        <p className="text-[11px] text-muted-foreground">
                          O Hub de Vídeos pode não carregar agora. Já estamos cientes — se continuar, toque ao lado pra avisar o suporte.
                        </p>
                      </div>
                    </div>
                    <SupportDiagnosticButton 
                      error={(licenses as any)?._schemaError} 
                      context="Dashboard - Erro de Schema (Table Missing)"
                      label="Reportar Erro"
                      variant="outline"
                    />
                  </CardContent>
                </Card>
              )}


              <QuickHelpStrip />

              {showTrialCard && trialParam !== 'true' && (
                <TrialActivationCard key={user?.id} onDone={handleTrialActivated} onRefresh={() => void refetchLicenses()} />
              )}



              <WelcomeProfileDialog />

              {licenses && licenses.length > 0 && (
                <OnboardingChecklist
                  hasActiveLicense={!!activeLicense}
                  onGoToLicense={() => {
                    const el = document.getElementById("status-operacional");
                    if (el) el.scrollIntoView({ behavior: "smooth" });
                  }}
                  onCopyCredentials={() => { copyPrimary(); return !!primary }}
                />
              )}

              <RedeemCodeCard licenses={licenses ?? []} onDone={() => void refetchLicenses()} />

              <TrainingNudge licenses={licenses ?? []} serverNow={serverNow} />

              {activeLicense && (

                <section className="enterprise-surface overflow-hidden" aria-labelledby="usage-title">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 px-5 py-4">
                    <div>
                      <h2 id="usage-title" className="font-mono text-sm font-bold uppercase">Como usar sua licença</h2>
                      <p className="mt-1 text-xs text-muted-foreground">Passo a passo rápido + tempo restante</p>
                    </div>
                    <Sparkles className="h-5 w-5 text-primary" />
                  </div>
                  <div className="grid gap-5 p-5 md:grid-cols-[1fr_auto]">
                    <ol className="space-y-3 text-sm">
                      {[
                        { t: 'Baixe o Shadow', d: 'Use os botões na seção "Downloads" abaixo para pegar o APK correto para o seu plano.' },
                        { t: 'Instale no Android', d: 'Desative o Play Protect antes de instalar (Play Store → Menu → Play Protect → Configurações).' },
                        { t: 'Faça login no app', d: 'Use o botão "Mostrar dados da licença" ao lado para revelar usuário, e-mail e senha, e cole no Shadow.' },
                        { t: 'Renovação', d: expiry?.renewalNote ?? '' },
                      ].map((step, i) => (
                        <li key={i} className="flex gap-3">
                          <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-primary/40 bg-primary/10 font-mono text-[10px] font-bold text-primary">{i + 1}</span>
                          <div>
                            <div className="font-semibold">{step.t}</div>
                            <div className="text-xs text-muted-foreground">{step.d}</div>
                          </div>
                        </li>
                      ))}
                    </ol>
                    <div className="flex flex-col items-center gap-2">
                      {expiry?.countdownAt ? (
                        <LicenseCountdown
                          target={expiry.countdownAt}
                          serverNow={serverNow}
                          title="Sua licença vence em"
                          note={
                            expiry?.kind === 'trial'
                              ? 'Seu teste dura 3 horas e 30 minutos a partir da ativação. Quando o contador zerar, o login é encerrado automaticamente.'
                              : 'Contador dos dias que você comprou. Quando zerar, o login é encerrado — renove antes para não perder o acesso.'
                          }
                        />
                      ) : (
                        <div className="flex flex-col items-center justify-center rounded-lg border-2 border-primary/30 bg-primary/5 px-6 py-5 font-mono text-primary">
                          <div className="text-[10px] font-bold uppercase">Sua licença</div>
                          <div className="mt-1 text-3xl font-black uppercase">Vitalícia</div>
                          <div className="mt-2 max-w-[16rem] text-center text-[10px] normal-case leading-relaxed text-muted-foreground">
                            Não expira. Só a mensalidade do servidor precisa estar em dia.
                          </div>
                        </div>
                      )}
                      {expiry?.active && !expiry.paused && expiry.kind !== 'trial' && daysLeft !== null && daysLeft <= 5 && (
                        <div className="w-full max-w-[16rem] rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-center">
                          <div className="flex items-center justify-center gap-1.5 text-[11px] font-semibold text-amber-500">
                            <AlertTriangle className="h-3.5 w-3.5" />
                            {daysLeft <= 0 ? 'Vencendo agora' : daysLeft === 1 ? 'Vence amanhã' : `Vence em ${daysLeft} dias`}
                          </div>
                          <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">
                            Renove antes de zerar para não perder o acesso.
                          </p>
                          <Button size="sm" asChild className="mt-2 h-8 w-full text-xs font-semibold">
                            <Link to="/planos">Renovar agora</Link>
                          </Button>
                        </div>
                      )}
                      {expiry?.serverDueAt && (
                        <div className="max-w-[16rem] rounded-md border border-border/60 bg-background/50 px-3 py-2 text-center font-mono text-[10px] leading-relaxed text-muted-foreground">
                          Mensalidade do servidor (cobrança separada): vence em{' '}
                          <span className="text-foreground">
                            {new Date(expiry.serverDueAt).toLocaleDateString('pt-BR')}
                          </span>
                        </div>
                      )}
                    </div>


                  </div>
                </section>
              )}

              <section id="minhas-licencas" tabIndex={-1} className="enterprise-surface scroll-mt-6 overflow-hidden shadow-[0_0_25px_rgba(var(--primary),0.05)] border-primary/10" aria-labelledby="licenses-title">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 px-5 py-4 bg-primary/5">
                  <div>
                    <h2 id="licenses-title" className="font-mono text-sm font-bold uppercase tracking-widest text-primary">Minhas licenças</h2>
                    <p className="mt-1 text-[10px] uppercase tracking-tighter text-muted-foreground/60">Selecione uma licença para ver os detalhes do seu acesso.</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <SupportDiagnosticButton
                      licenses={licenses as any[]}
                      error={licensesError}
                      context="Painel do cliente — seção Status Operacional"
                      label="Reportar Incidente"
                    />
                    <KeyRound className="h-5 w-5 text-primary" />
                  </div>
                </div>
                <div className="grid gap-3 p-5 lg:grid-cols-2">
                  <div className="grid gap-2 sm:grid-cols-3 lg:col-span-2">
                    {[
                      { icon: Clock, t: 'Monitoramento em Tempo Real', d: 'O contador de validade é sincronizado com o servidor central — a expiração é absoluta.' },
                      { icon: Sparkles, t: 'Guia de Operação', d: 'Acesse a documentação técnica no topo para configurar bypass e Play Protect.' },
                      { icon: LifeBuoy, t: 'Suporte Tático', d: 'Dificuldades técnicas? Nossa equipe de suporte via chat está pronta para agir.' },
                    ].map((tip) => (
                      <div key={tip.t} className="flex gap-2.5 rounded-md border border-primary/20 bg-primary/5 p-4 transition-all hover:bg-primary/10">
                        <tip.icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                        <div>
                          <div className="text-[10px] font-bold uppercase tracking-wider text-primary">{tip.t}</div>
                          <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground/80">{tip.d}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                  {user === undefined || licensesLoading ? (
                    <p className="text-sm text-muted-foreground">Carregando licenças…</p>
                  ) : licensesError ? (
                    <div className="flex flex-wrap items-center gap-3 text-sm text-destructive">
                      <span>Não foi possível carregar suas licenças.</span>
                      <Button size="sm" variant="outline" onClick={() => void refetchLicenses()}>Tentar novamente</Button>
                      <SupportDiagnosticButton
                        licenses={licenses as any[]}
                        error={licensesError}
                        context="Falha ao carregar licenças no painel"
                      />
                    </div>
                  ) : (licenses ?? []).length === 0 ? (
                    <div className="lg:col-span-2">
                      <EmptyState
                        icon={PackageOpen}
                        title="Nenhuma licença ativa"
                        description="Assine um plano para liberar seu acesso ao servidor e aos downloads exclusivos."
                        action={{ label: 'Ver planos', to: '/planos' }}
                        secondary={{ label: 'Abrir suporte', to: '/suporte' }}
                      />
                    </div>
                  ) : (<>
                  <div className="lg:col-span-2 space-y-2" aria-label="Suas licenças">
                    {visibleLicenses.length === 0 && (
                      <p className="text-sm text-muted-foreground">Você removeu todos os logins antigos do painel. Nenhuma licença ativa no momento.</p>
                    )}
                    {visibleLicenses.map((license: any) => {
                      const s = licenseExpiryState(license, serverNow)
                      const open = isLicenseOpen(license.id)
                      const summary = s.paused
                        ? 'Pausada'
                        : s.active
                          ? (s.daysLeft !== null ? `${Math.max(0, s.daysLeft)} dia${s.daysLeft === 1 ? '' : 's'} restantes` : 'Vitalícia')
                          : 'Inativa'
                      const active = isLicenseActive(license)
                      const licenseDownloads = active ? downloadsForLicense(license) : []
                      const state = s
                      const dead = isDeadLicense(license)
                      return (
                        <div key={license.id} className="space-y-2">
                        <div className="flex items-stretch gap-2">
                        <button
                          type="button"
                          id={`licenca-${license.id}`}
                          aria-expanded={open}
                          onClick={() => toggleLicenseOpen(license.id)}
                          className={cn(
                            "flex min-w-0 flex-1 scroll-mt-16 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-3 text-left text-sm transition-colors",
                            open ? "border-primary/60 bg-primary/10" : "border-border/60 bg-background/40 hover:border-primary/40",
                          )}
                        >
                          <span className={cn("h-2 w-2 shrink-0 rounded-full", s.active ? "bg-primary" : s.paused ? "bg-amber-500" : "bg-destructive")} />
                          <span className="font-semibold text-foreground">{planLabel(license.plan_slug, license.is_trial)}</span>
                          <span className="truncate font-mono text-[11px] text-muted-foreground">{license.yaarsa_email}</span>
                          <span className={cn(
                            "ml-auto font-mono text-[10px] uppercase tracking-wider",
                            s.paused ? "text-amber-500" : s.active ? "text-primary" : "text-destructive",
                          )}>
                            {summary}
                          </span>
                          {license.hidden_by_user_at && <span className="text-[10px] text-muted-foreground">(removido)</span>}
                          <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
                        </button>
                        {dead && !active && !license.suspended_at && !license.removed_from_dashboard_at && user?.id && (
                          <Button
                            type="button"
                            size="icon"
                            variant="outline"
                            className="h-auto min-h-10 w-10 shrink-0 rounded-lg text-muted-foreground hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
                            aria-label={`Remover do painel: ${planLabel(license.plan_slug, license.is_trial)} ${license.yaarsa_email ?? ''}`}
                            title="Remover licença inativa do painel"
                            onClick={() => {
                              setRemovalError(null)
                              setRemoval({
                                id: license.id,
                                ownerId: user.id,
                                label: planLabel(license.plan_slug, license.is_trial),
                                email: license.yaarsa_email ?? null,
                              })
                            }}
                          >
                            <Trash2 className="size-4" aria-hidden="true" />
                          </Button>
                        )}
                        </div>
                        {open && (
                      <Card className="border-border/60 bg-background/40 shadow-none transition-all hover:border-primary/40 hover:bg-background/50">
                        <CardContent className="space-y-4 p-5">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <div className="font-semibold">{planLabel(license.plan_slug, license.is_trial)}</div>
                              <div className="text-xs text-muted-foreground">{license.yaarsa_email}</div>
                            </div>
                            <div className="flex flex-col items-end gap-1.5">
                              <span className={cn(
                                "rounded border px-2 py-1 font-mono text-[9px] uppercase font-bold tracking-widest",
                                state.paused ? 'border-amber-400/40 bg-amber-400/10 text-amber-500' : 
                                active ? 'border-primary/30 bg-primary/10 text-primary shadow-[0_0_8px_rgba(var(--primary),0.2)]' : 
                                'border-destructive/30 bg-destructive/10 text-destructive'
                              )}>
                                {state.paused ? 'Pausada' : active ? 'Ativa' : 'Inativa'}
                              </span>
                              {active && state.countdownAt && (
                                <LicenseCountdown compact target={state.countdownAt} serverNow={serverNow} />
                              )}
                            </div>
                          </div>
                          {license.is_trial && active && state.countdownAt && (
                            <div className="rounded-md border border-primary/30 bg-primary/5 p-4">
                              <LicenseCountdown
                                target={state.countdownAt}
                                serverNow={serverNow}
                                title="Seu teste grátis termina em"
                                note="Quando zerar, o login para de funcionar no BTmob. Gostou? Garanta seu acesso antes de acabar."
                              />
                              <div className="mt-3 flex flex-wrap gap-2">
                                <Button size="sm" asChild><Link to="/planos">Ver planos</Link></Button>
                              </div>
                              {TELEGRAM_BONUS_LIVE && new Date(state.countdownAt).getTime() - serverNow < 60 * 60 * 1000 && (
                                <div className="mt-3 rounded-md border border-border/60 bg-background/60 p-3 text-xs">
                                  <div className="font-semibold text-foreground">Quer receber mais tempo?</div>
                                  <p className="mt-1 text-muted-foreground">Entre no nosso canal do Telegram e ganhe 1 hora de graça!</p>
                                  <Button size="sm" variant="outline" className="mt-2" asChild>
                                    <a href={SOCIAL_LINKS.telegram} target="_blank" rel="noreferrer">Entrar no canal</a>
                                  </Button>
                                </div>
                              )}
                            </div>
                          )}
                          {dead && license.hidden_by_user_at && (
                            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs">
                              <p className="text-muted-foreground">
                                <span className="font-semibold text-foreground">Este login não pode mais ser usado.</span>{' '}
                                Ele foi desativado (cancelado, vencido ou por atraso na mensalidade do servidor). Você pode tirá-lo do painel — nada é apagado e o suporte continua vendo o histórico.
                              </p>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={hidingId === license.id}
                                onClick={() => void toggleHidden(license, !license.hidden_by_user_at)}
                              >
                                {license.hidden_by_user_at ? 'Voltar para o painel' : hidingId === license.id ? 'Removendo…' : 'Remover do painel'}
                              </Button>
                            </div>
                          )}
                          {(() => {
                            const fmt = (iso?: string | null) =>
                              iso
                                ? new Date(iso).toLocaleString('pt-BR', {
                                    day: '2-digit', month: '2-digit', year: 'numeric',
                                    hour: '2-digit', minute: '2-digit',
                                    timeZone: 'America/Sao_Paulo',
                                  }) + ' (BRT)'
                                : '—'
                            // Fim real da licença: se pausada, vale a data guardada na pausa.
                            const endIso = state.paused
                              ? (license.expires_at_before_suspend ?? license.expires_at)
                              : license.expires_at
                            const startMs = license.created_at ? new Date(license.created_at).getTime() : null
                            const endMs = endIso ? new Date(endIso).getTime() : null
                            const totalDays =
                              startMs && endMs ? Math.max(0, Math.round((endMs - startMs) / 86400000)) : null
                            return (
                              <div className="grid gap-x-6 gap-y-3 rounded-md border border-border/50 bg-background/50 p-4 font-mono text-[11px] sm:grid-cols-2">
                                <div className="flex flex-col gap-0.5">
                                  <span className="text-[9px] uppercase tracking-wider text-muted-foreground/60">Comprada em</span>
                                  <span className="text-foreground font-medium">{fmt(license.created_at)}</span>
                                </div>
                                <div className="flex flex-col gap-0.5">
                                  <span className="text-[9px] uppercase tracking-wider text-muted-foreground/60">{state.paused ? 'Venceria em' : 'Vence em'}</span>
                                  <span className="text-foreground font-medium">{endIso ? fmt(endIso) : 'Vitalícia'}</span>
                                </div>
                                <div className="flex flex-col gap-0.5 border-t border-border/40 pt-2 sm:border-t-0 sm:pt-0">
                                  <span className="text-[9px] uppercase tracking-wider text-muted-foreground/60">Período contratado</span>
                                  <span className="text-foreground font-medium">{totalDays !== null ? `${totalDays} dia${totalDays === 1 ? '' : 's'}` : 'Vitalícia'}</span>
                                </div>
                                <div className="flex flex-col gap-0.5 border-t border-border/40 pt-2 sm:border-t-0 sm:pt-0">
                                  <span className="text-[9px] uppercase tracking-wider text-muted-foreground/60">Dias restantes</span>
                                  <span className={cn(
                                    "font-bold",
                                    state.paused ? "text-amber-500" : (state.daysLeft !== null && state.daysLeft <= 3) ? "text-destructive" : "text-primary"
                                  )}>
                                    {state.paused
                                      ? 'CONGELADOS'
                                      : state.daysLeft !== null
                                        ? `${Math.max(0, state.daysLeft)} DIAS`
                                        : '∞ ILIMITADO'}
                                  </span>
                                </div>
                                <div className="flex flex-col gap-0.5 border-t border-border/40 pt-2 sm:col-span-2">
                                  <span className="text-[9px] uppercase tracking-wider text-muted-foreground/60">Servidor (IP do nó)</span>
                                  <span className="text-foreground font-bold tracking-tight">{license.server_ip || 'AGUARDANDO PROVISIONAMENTO'}</span>
                                </div>
                                {state.serverDueAt && (
                                  <div className="flex flex-col gap-0.5 border-t border-border/40 pt-2 sm:col-span-2">
                                    <span className="text-[9px] uppercase tracking-wider text-muted-foreground/60">Mensalidade do servidor (Cobrança separada)</span>
                                    <span className="text-foreground font-medium">{fmt(state.serverDueAt)}</span>
                                  </div>
                                )}
                              </div>
                            )
                          })()}
                          <p className="text-[11px] leading-relaxed text-muted-foreground">{state.renewalNote}</p>


                          <div className="border-t border-border/50 pt-3">
                            <LicensePauseControls license={license} state={state} onDone={() => void refetchLicenses()} />
                          </div>

                          <div className="border-t border-border/50 pt-3">
                            <LicenseAccessTools
                              licenseId={license.id}
                              paused={state.paused}
                              last2faResetAt={(license as any).last_2fa_reset_at ?? null}
                              onDone={() => void refetchLicenses()}
                            />
                          </div>

                          <div className="flex flex-wrap gap-2 border-t border-border/50 pt-3">
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 font-mono text-[9px] uppercase tracking-wider"
                              onClick={() => setRevealed((prev) => ({ ...prev, [license.id]: !prev[license.id] }))}
                            >
                              {revealed[license.id] ? <EyeOff className="mr-1.5 h-3.5 w-3.5 text-primary" /> : <Eye className="mr-1.5 h-3.5 w-3.5 text-primary" />}
                              {revealed[license.id] ? 'Ocultar dados da licença' : 'Mostrar dados da licença'}
                            </Button>
                          </div>
                          <div className="space-y-3">

                            {revealed[license.id] && (
                              <div className="animate-in fade-in slide-in-from-top-1 duration-200 space-y-2.5 rounded-md border border-primary/20 bg-primary/5 p-4 font-mono text-xs">
                                <div className="flex items-center gap-2 mb-2">
                                  <KeyRound className="h-3.5 w-3.5 text-primary" />
                                  <span className="text-[10px] font-bold uppercase tracking-widest text-primary">Credenciais de Acesso</span>
                                </div>
                                {[
                                  { label: 'Usuário', value: license.yaarsa_username || license.yaarsa_email },
                                  { label: 'E-mail', value: license.yaarsa_email },
                                  { label: 'Senha', value: license.password ?? '••••••' },
                                  { label: 'Servidor', value: license.server_ip || '—' },
                                ].map((row) => (
                                  <div key={row.label} className="flex items-center justify-between gap-2 border-b border-primary/10 pb-1.5 last:border-0 last:pb-0">
                                    <span className="text-[9px] uppercase text-muted-foreground/70">{row.label}</span>
                                    <button
                                      type="button"
                                      className="group flex items-center gap-2 truncate font-medium text-foreground transition-colors hover:text-primary"
                                      onClick={() => { navigator.clipboard.writeText(String(row.value ?? '').trim()); toast.success('Copiado!') }}
                                    >
                                      <span data-sensitive className="truncate">{row.value}</span>
                                      <Copy className="h-3 w-3 shrink-0 opacity-40 transition-opacity group-hover:opacity-100" />
                                    </button>
                                  </div>
                                ))}
                                <p className="pt-2 text-[10px] italic leading-tight text-primary/60">
                                  * Use estes dados estritamente no painel Shadow. O compartilhamento de credenciais resultará em banimento imediato.
                                </p>
                              </div>
                            )}
                          </div>
                          {licenseDownloads.length > 0 && (
                            <div className="flex flex-wrap gap-2 border-t border-border/50 pt-3">
                              {licenseDownloads.map((file: { url: string; label: string }) => (
                                <Button key={file.url} size="sm" variant="outline" asChild>
                                  <a href={file.url} target="_blank" rel="noreferrer">
                                    <Download className="mr-2 h-4 w-4" />{file.label}<ExternalLink className="ml-2 h-3 w-3" />
                                  </a>
                                </Button>
                              ))}
                            </div>
                          )}
                        </CardContent>
                      </Card>
                        )}
                        </div>
                    )
                  })}
                    {hiddenCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowHidden((v) => !v)}
                        className="text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                      >
                        {showHidden ? 'Esconder logins removidos' : `Mostrar ${hiddenCount} login${hiddenCount > 1 ? 's' : ''} removido${hiddenCount > 1 ? 's' : ''}`}
                      </button>
                    )}
                  </div>
                  </>)}
                  </div>
              </section>

              <section id="downloads" tabIndex={-1} className="enterprise-surface scroll-mt-6 overflow-hidden" aria-labelledby="downloads-title">
                <div className="flex items-center justify-between border-b border-border/50 px-5 py-4">
                  <div><h2 id="downloads-title" className="font-mono text-sm font-bold uppercase">Downloads</h2><p className="mt-1 text-xs text-muted-foreground">Arquivos liberados para o seu plano</p></div>
                  <Download className="h-5 w-5 text-primary" />
                </div>
                <div className="divide-y divide-border/50">
                  {updatesLoading ? (
                    <p className="p-5 text-sm text-muted-foreground">Carregando downloads…</p>
                  ) : updatesError ? (
                    <div className="flex flex-wrap items-center gap-3 p-5 text-sm text-destructive">
                      <span>Não foi possível carregar os downloads.</span>
                      <Button size="sm" variant="outline" onClick={() => void refetchUpdates()}>Tentar novamente</Button>
                    </div>
                  ) : updates.length === 0 && fallbackDownloads.length === 0 ? (
                    <div className="p-5">
                      <EmptyState
                        icon={Inbox}
                        title="Nenhum download disponível"
                        description="Os arquivos do seu plano aparecerão aqui assim que a liberação for confirmada."
                        action={{ label: 'Ver planos', to: '/planos' }}
                        secondary={{ label: 'Abrir suporte', to: '/suporte' }}
                      />
                    </div>
                  ) : updates.length > 0 ? updates.map((update: any) => (
                    <div key={update.id} className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">

                      <div><div className="font-semibold">{update.title}</div><div className="font-mono text-xs text-muted-foreground">v{update.version} · {update.filename}</div></div>
                      <Button size="sm" variant="outline" disabled={downloadingId === update.id} onClick={() => void downloadUpdate(update.id)}><Download className="mr-2 h-4 w-4" />{downloadingId === update.id ? 'Preparando…' : 'Baixar'}</Button>
                    </div>
                  )) : fallbackDownloads.map((file) => (
                    <div key={file.url} className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <div className="font-semibold">{file.label}</div>
                        <div className="font-mono text-xs text-muted-foreground">Liberado pela sua licença{file.note ? ` · ${file.note}` : ''}</div>
                      </div>
                      <Button size="sm" variant="outline" asChild>
                        <a href={file.url} target="_blank" rel="noreferrer"><Download className="mr-2 h-4 w-4" />Baixar <ExternalLink className="ml-2 h-3 w-3" /></a>
                      </Button>
                    </div>
                  ))}
                </div>
              </section>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                <PromotionsWidget />
                <ReferralsWidget />
                <div className="terminal-card p-4 relative overflow-hidden group">
                  <div className="flex items-start justify-between">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <Store className="h-4 w-4 text-primary" />
                        <span className="font-mono text-[10px] uppercase tracking-widest text-primary font-bold">{t('nav.market')}</span>
                      </div>
                      <p className="text-[11px] text-muted-foreground leading-relaxed">
                        Módulos adicionais e ativos exclusivos.
                      </p>
                    </div>
                    <div className="h-8 w-8 rounded-full border border-primary/20 flex items-center justify-center text-primary group-hover:bg-primary group-hover:text-black transition-colors shrink-0">
                      <ArrowRight className="h-4 w-4" />
                    </div>
                  </div>
                  <Link to="/mercado" className="absolute inset-0 z-10" />
                </div>
                <div className="terminal-card p-4 relative overflow-hidden group">
                  <div className="flex items-start justify-between">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <Gift className="h-4 w-4 text-primary" />
                        <span className="font-mono text-[10px] uppercase tracking-widest text-primary font-bold">{t('nav.gifts')}</span>
                      </div>
                      <p className="text-[11px] text-muted-foreground leading-relaxed">
                        Gerencie seus cartões presente.
                      </p>
                    </div>
                    <div className="h-8 w-8 rounded-full border border-primary/20 flex items-center justify-center text-primary group-hover:bg-primary group-hover:text-black transition-colors shrink-0">
                      <ArrowRight className="h-4 w-4" />
                    </div>
                  </div>
                  <Link to="/presentes" className="absolute inset-0 z-10" />
                </div>
              </div>

              <section id="historico" tabIndex={-1} className="enterprise-surface scroll-mt-6 overflow-hidden" aria-labelledby="historico-title">
                <div className="flex items-center justify-between border-b border-border/50 px-5 py-4">
                  <div><h2 id="historico-title" className="font-mono text-sm font-bold uppercase">Histórico de compras</h2><p className="mt-1 text-xs text-muted-foreground">Todos os seus pedidos e entregas</p></div>
                  <Receipt className="h-5 w-5 text-primary" />
                </div>
                <div className="p-5">
                  <OrderHistory />
                </div>
              </section>

              <SiteUpdatesSection />

              <AnnouncementsSection />
            </div>
            <AlertDialog open={!!selectedRemoval} onOpenChange={(open) => {
              if (!open && !removalPending.current) setRemoval(null)
            }}>
              <AlertDialogContent className="rounded-xl">
                <AlertDialogHeader>
                  <AlertDialogTitle>Remover licença do painel?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Esta licença inativa será removida da sua lista. Você não poderá restaurá-la pelo painel.
                    O histórico fica disponível para o suporte.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm">
                  <p className="font-semibold">{selectedRemoval?.label}</p>
                  {selectedRemoval?.email && <p className="break-all text-muted-foreground">{selectedRemoval.email}</p>}
                </div>
                {removalError && <p role="alert" className="text-sm text-destructive">{removalError}</p>}
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={removing}>Cancelar</AlertDialogCancel>
                  <Button type="button" variant="destructive" disabled={removing} onClick={() => void confirmRemoval()}>
                    {removing ? 'Removendo…' : 'Remover do painel'}
                  </Button>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </main>
        </SidebarInset>
        <SupportFloatingWidget />
      </div>
      
      <SecurityWelcomeDialog />
      <WhatsappGroupDialog />
      <TutorialHintDialog open={tutorialOpen} onClose={() => setTutorialOpen(false)} />
    </SidebarProvider>
  )
}
