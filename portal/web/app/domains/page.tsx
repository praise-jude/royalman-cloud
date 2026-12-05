"use client";
import { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { SearchBox, SearchResults } from "@/components/search";
import { TestModeBanner, useCatalog } from "@/lib/catalog";

function Domains() {
  const q = useSearchParams().get("q") ?? "";
  const { data: cat } = useCatalog();
  return (
    <>
      <TestModeBanner cat={cat} />
      <div className="wrap section stack" style={{ gap: 20 }}>
        <div><h1 style={{ fontSize: 36 }}>Find a domain</h1><p className="soft" style={{ marginTop: 8 }}>Live availability from the registrar. Prices in naira, renewal shown up front.</p></div>
        <SearchBox initial={q} autoFocus={!q} />
        <SearchResults q={q} />
        <div className="row small muted"><Link href="/domains/pricing">All extensions & prices</Link> · <Link href="/domains/transfer">Transfer a domain to us</Link></div>
      </div>
    </>
  );
}
// The heading is in the fallback too, so the page Google reads (rendered before the search box loads) has it.
export default function Page() { return <Suspense fallback={<div className="wrap section"><h1 style={{ fontSize: 36 }}>Find a domain</h1><p className="soft" style={{ marginTop: 8 }}>Live availability from the registrar. Prices in naira, renewal shown up front.</p></div>}><Domains /></Suspense>; }
