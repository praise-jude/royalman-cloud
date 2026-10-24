"use client";
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { api } from "@/lib/api";

function Verify() {
  const token = useSearchParams().get("token") ?? "";
  const [state, setState] = useState<"working" | "ok" | string>("working");
  useEffect(() => { api("POST", "/api/account/verify-email", { token }).then(() => setState("ok")).catch((e) => setState(e.message)); }, [token]);
  return (
    <div className="wrap section" style={{ maxWidth: 480 }}>
      <div className="card stack">
        <h1 style={{ fontSize: 28 }}>Email confirmation</h1>
        {state === "working" ? <p className="muted">Confirming…</p> : state === "ok" ? <p className="okmsg">Your email is confirmed. <Link href="/account">Go to your account</Link></p> : <p className="err">{state}</p>}
      </div>
    </div>
  );
}
export default function Page() { return <Suspense><Verify /></Suspense>; }
