import { redirect } from "next/navigation";
import { currentUser } from "@/lib/session";
import { AppProvider } from "@/components/app-context";
import { Shell } from "@/components/shell";
import { ForcePassword } from "@/components/force-password";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await currentUser();
  if (!me) redirect("/login");
  if (me.mustChangePassword) return <ForcePassword name={me.fullName.split(" ")[0]} />;
  return (
    <AppProvider me={me}>
      <Shell>{children}</Shell>
    </AppProvider>
  );
}
