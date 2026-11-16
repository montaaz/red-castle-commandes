import { redirect } from "next/navigation";
import { currentUser, HOME } from "@/lib/session";
import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const me = await currentUser();
  if (me) redirect(HOME[me.role]);
  return <LoginForm />;
}
