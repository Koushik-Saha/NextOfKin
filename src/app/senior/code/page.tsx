import { redirect } from "next/navigation";
import { CodeForm } from "@/components/senior/CodeForm";
import { getSeniorSession } from "@/lib/auth/session";

export default async function SeniorCodePage() {
  if (await getSeniorSession()) redirect("/senior/who-can-see");
  return (
    <main className="mx-auto max-w-[390px] px-7 py-10">
      <CodeForm />
    </main>
  );
}
