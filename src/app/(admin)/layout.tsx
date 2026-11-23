import Link from "next/link";
import { currentSession, signOut } from "@/auth";
import { TranWordmark } from "@/components/tran-wordmark";
import { AdminNav } from "@/components/admin-nav";
import { MobileNav } from "@/components/mobile-nav";
import { SubmitButton } from "@/components/submit-button";

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await currentSession();

  async function signOutAction() {
    "use server";
    await signOut({ redirectTo: "/login" });
  }

  return (
    <div className="flex min-h-screen flex-col lg:flex-row">
      {/* Mobil: smal toppbar med hamburgarmeny - synlig under lg */}
      <div className="flex items-center justify-between border-b border-tran-black px-4 py-3 lg:hidden">
        <Link href="/" className="flex items-center">
          <TranWordmark className="h-6 w-auto" />
        </Link>
        <MobileNav email={session?.user?.email} signOutAction={signOutAction} />
      </div>

      {/* Desktop: vänsterkolumn - dold under lg. Sticky (inte i normalt
          dokumentflöde) så den följer med i vyn när <main> scrollar,
          i stället för att scrolla bort med resten av sidan. */}
      <aside className="hidden w-56 shrink-0 flex-col border-r border-tran-black lg:sticky lg:top-0 lg:flex lg:h-screen lg:overflow-y-auto">
        <Link
          href="/"
          className="flex items-center border-b border-tran-black px-6 py-6"
        >
          <TranWordmark className="h-7 w-auto" />
        </Link>
        <AdminNav />
        <div className="mt-auto flex flex-col gap-3 border-t border-tran-black px-6 py-5 text-xs text-tran-muted">
          <span className="truncate">{session?.user?.email}</span>
          <form action={signOutAction}>
            <SubmitButton className="tran-label w-full border border-tran-black px-3 py-1.5 text-left transition-colors hover:border-tran-red hover:text-tran-red">
              Logga ut
            </SubmitButton>
          </form>
        </div>
      </aside>

      {/* min-w-0 är kritiskt: en flex-1-item har annars min-width:auto,
          som låter EN lång, obruten sträng (t.ex. en rå SQL-felrad)
          tvinga hela innehållsytan - och därmed hela sidan - bredare än
          skärmen, så att allt annat (rutnät, tabeller) klämts ihop till
          en smal remsa i vänsterkanten i stället för att fylla vyn. */}
      <main className="min-w-0 flex-1 px-4 py-6 lg:px-8 lg:py-8">{children}</main>
    </div>
  );
}
