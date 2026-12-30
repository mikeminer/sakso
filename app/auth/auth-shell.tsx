// SPDX-License-Identifier: AGPL-3.0-only
import Link from "next/link";

export function AuthShell({ title, message, children }: { title: string; message: string; children?: React.ReactNode }) {
  return (
    <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: "24px", fontFamily: "var(--font-sans), system-ui, sans-serif" }}>
      <section style={{ maxWidth: 520, width: "100%", background: "#fff", border: "1px solid #e3dccb", borderRadius: 16, padding: "28px 26px", boxShadow: "0 8px 30px rgba(0,0,0,.06)" }}>
        <p style={{ margin: 0, fontSize: 13, letterSpacing: ".12em", textTransform: "uppercase", color: "#8a6d1f" }}>Sakso · Accesso SmartPass</p>
        <h1 style={{ fontSize: 24, margin: "10px 0 12px" }}>{title}</h1>
        <p style={{ lineHeight: 1.55, margin: "0 0 20px" }}>{message}</p>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>{children}</div>
      </section>
    </main>
  );
}

export const buttonStyle: React.CSSProperties = {
  display: "inline-block",
  padding: "10px 16px",
  borderRadius: 10,
  background: "#1f2328",
  color: "#fff",
  textDecoration: "none",
  fontWeight: 600,
};

export function LoginLink({ label = "Accedi con SmartPass" }: { label?: string }) {
  return (
    <a href="/auth/login" style={buttonStyle}>
      {label}
    </a>
  );
}

export { Link };
