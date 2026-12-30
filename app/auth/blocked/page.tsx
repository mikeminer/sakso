// SPDX-License-Identifier: AGPL-3.0-only
import { AuthShell, LoginLink, buttonStyle } from "../auth-shell";
import { blockedMessage, blockedTitle, smartpassPublicUrl, type EligibilityState } from "@/lib/smartpass/core";

export const dynamic = "force-dynamic";

const states: EligibilityState[] = ["pending_activation", "expired", "suspended", "mfa_required", "unavailable"];

export default async function BlockedPage({ searchParams }: { searchParams: Promise<{ state?: string }> }) {
  const { state } = await searchParams;
  const s: EligibilityState = states.includes(state as EligibilityState) ? (state as EligibilityState) : "unavailable";
  return (
    <AuthShell title={blockedTitle(s)} message={blockedMessage(s).replace("ProntoStudio", "Sakso")}>
      <a href={smartpassPublicUrl() + "/subscription"} style={buttonStyle}>
        Gestisci abbonamento SmartPass
      </a>
      <LoginLink label="Riprova" />
    </AuthShell>
  );
}
