import { Centre } from "./centre";

type Params = { [k: string]: string | string[] | undefined };
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);

export default async function Page({ searchParams }: { searchParams: Promise<Params> }) {
  const p = await searchParams;
  return <Centre id={one(p.id)} secret={one(p.key)} asked={one(p.tool)} />;
}
