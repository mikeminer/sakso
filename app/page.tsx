// SPDX-License-Identifier: AGPL-3.0-only
import { saksoSourceUrl } from "@/lib/source-url";
import { SaksoApp } from "./sakso-app";

export const dynamic = "force-dynamic";

export default function HomePage() {
  return <SaksoApp sourceUrl={saksoSourceUrl()} />;
}
