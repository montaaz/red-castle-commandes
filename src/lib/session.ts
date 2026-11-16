import { cookies } from "next/headers";
import { COOKIE, userFromToken } from "./auth";

export async function currentUser() {
  return userFromToken((await cookies()).get(COOKIE)?.value);
}

export const HOME: Record<string, string> = {
  ADMIN: "/tableau",
  MANAGER: "/tableau",
  KITCHEN: "/commandes",
  EMPLOYEE: "/commander",
};
