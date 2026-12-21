"use client";
// Old address of Admin → My apps → Variables.
import { useEffect } from "react";
import { Loading } from "@/components/ui";

export default function VariablesMoved() {
  useEffect(() => { const a = new URLSearchParams(window.location.search).get("app") || "forex-ai"; window.location.replace(`/my-apps?app=${a}&tab=variables`); }, []);
  return <Loading />;
}
