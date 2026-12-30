// SPDX-License-Identifier: AGPL-3.0-only
import { AuthShell, LoginLink } from "../auth-shell";

export const dynamic = "force-dynamic";

const messages: Record<string, [string, string]> = {
  state: ["Richiesta di accesso non valida", "Il parametro state non corrisponde o la richiesta è scaduta. Per sicurezza l'accesso è stato annullato. Riprova dalla pagina di accesso."],
  denied: ["Autorizzazione negata", "Hai negato l'autorizzazione SmartPass. L'accesso a Sakso non è stato completato. Puoi riprovare e scegliere Autorizza."],
  logout: ["Disconnesso", "Hai chiuso la sessione Sakso. Per usare di nuovo Sakso accedi con SmartPass."],
  config: ["Accesso SmartPass non configurato", "Il login SmartPass di Sakso non è configurato correttamente. Contatta l'amministratore."],
  idtoken: ["Verifica identità non riuscita", "Non è stato possibile verificare l'identità restituita da SmartPass. Riprova."],
  userinfo: ["Verifica identità non riuscita", "Non è stato possibile verificare l'identità restituita da SmartPass. Riprova."],
};

export default async function AuthErrorPage({ searchParams }: { searchParams: Promise<{ reason?: string }> }) {
  const { reason } = await searchParams;
  const [title, message] = messages[reason || ""] || ["Accesso SmartPass non riuscito", "Si è verificato un errore durante l'accesso con SmartPass. Riprova."];
  return (
    <AuthShell title={title} message={message}>
      <LoginLink label={reason === "logout" ? "Accedi di nuovo con SmartPass" : "Riprova con SmartPass"} />
    </AuthShell>
  );
}
