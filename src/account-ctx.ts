// The signed-in account, when the hosted build has sign-in. Kept free of Clerk so the demo page
// (which never signs anyone in) doesn't load it; src/account.tsx provides the value and the widgets.
import { createContext, useContext, type FC } from "react";
import type { Role } from "../shared/types";

export const authOn = import.meta.env.VITE_RUNTIME === "server" && !!import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;

export interface Account {
  name: string;
  team: string;
  personal: boolean; // their own space, not a team
  maxRole: Role;
  UserMenu: FC;
  TeamPage: FC;
}
export const AccountCtx = createContext<Account | null>(null);
export const useAccount = () => useContext(AccountCtx);
