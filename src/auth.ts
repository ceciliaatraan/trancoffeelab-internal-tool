import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import { cache } from "react";
import { DrizzleAdapter } from "@auth/drizzle-adapter";
import type { Adapter, AdapterUser } from "next-auth/adapters";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import {
  getAllowedGoogleHd,
  isCashierEmail,
  isEmailAllowed,
  resolveLoginRole,
} from "@/lib/allowlist";

/**
 * Google-profilen har fler fält än next-auth's inbyggda Profile-typ
 * exponerar (email_verified, hd) - vi typar bara det vi faktiskt läser.
 */
type GoogleProfile = {
  email?: string;
  email_verified?: boolean;
  hd?: string;
};

type AdminRole = "owner" | "staff" | "cashier";
type UserWithRole = AdapterUser & { role?: AdminRole | null };
type AdminUserRow = typeof schema.adminUsers.$inferSelect;

/**
 * admin_users-raden som lästes tillsammans med sessionen, per användare -
 * gäller bara den pågående sidvisningen/anropet (React cache), så
 * requireSignedInUser (current-admin.ts) slipper fråga databasen igen.
 * Utanför en sidvisning är den tom och den frågan körs som vanligt.
 */
export const adminUserReadWithSession = cache(() => new Map<string, AdminUserRow>());

const drizzleAdapter = DrizzleAdapter(db, {
  usersTable: schema.users,
  accountsTable: schema.accounts,
  sessionsTable: schema.sessions,
  verificationTokensTable: schema.verificationTokens,
});

/**
 * Samma adapter, men sessionen, användaren och rollen (admin_users) läses i
 * EN fråga - i stället för adapterns fråga plus en separat rollfråga i
 * session-callbacken. Körs vid varje sidvisning och varje anrop (proxy.ts),
 * så varje sparad tur till databasen märks.
 */
const adapter: Adapter = {
  ...drizzleAdapter,
  async getSessionAndUser(sessionToken) {
    const [row] = await db
      .select({ session: schema.sessions, user: schema.users, adminUser: schema.adminUsers })
      .from(schema.sessions)
      .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
      .leftJoin(schema.adminUsers, eq(schema.adminUsers.userId, schema.users.id))
      .where(eq(schema.sessions.sessionToken, sessionToken));
    if (!row) return null;
    if (row.adminUser) adminUserReadWithSession().set(row.user.id, row.adminUser);
    const user: UserWithRole = { ...row.user, role: row.adminUser?.role ?? null };
    return { session: row.session, user };
  },
};

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter,
  session: { strategy: "database" },
  providers: [Google],
  pages: {
    signIn: "/login",
    error: "/login",
  },
  callbacks: {
    async signIn({ user, profile }) {
      const email = user.email ?? profile?.email ?? null;
      const googleProfile = profile as GoogleProfile | undefined;

      const emailVerified = googleProfile?.email_verified === true;
      const allowedHd = getAllowedGoogleHd();
      const hdMatches = allowedHd === null || googleProfile?.hd === allowedHd;
      const listed = isEmailAllowed(email) || isCashierEmail(email);
      const allowed = listed && emailVerified && hdMatches;

      if (!allowed) {
        await db.insert(schema.auditLog).values({
          actorEmail: email,
          action: "signin_rejected",
          success: false,
          metadata: {
            reason: !listed
              ? "email_not_allowlisted"
              : !emailVerified
                ? "email_not_verified"
                : "hd_mismatch",
            hd: googleProfile?.hd ?? null,
          },
        });
        return false;
      }

      return true;
    },
    async session({ session, user }) {
      // Rollen följer med från getSessionAndUser ovan (samma fråga).
      const role = (user as UserWithRole).role;
      if (role) {
        session.user.role = role;
      }
      return session;
    },
  },
  events: {
    /**
     * Körs bara för sign-ins som redan passerat signIn-callbacken ovan,
     * dvs. bara allowlistade konton. Skapar admin_users-raden första
     * gången. Rollen styrs av listorna via resolveLoginRole: ett konto som
     * bara står i ALLOWED_CASHIER_EMAILS är alltid kassabiträde, annars
     * rörs en redan satt roll inte.
     */
    async signIn({ user }) {
      if (!user.id || !user.email) return;

      const [existing] = await db
        .select({ role: schema.adminUsers.role })
        .from(schema.adminUsers)
        .where(eq(schema.adminUsers.userId, user.id));
      const role = resolveLoginRole(user.email, existing?.role ?? null);

      await db
        .insert(schema.adminUsers)
        .values({
          userId: user.id,
          email: user.email,
          lastLoginAt: new Date(),
          ...(role ? { role } : {}),
        })
        .onConflictDoUpdate({
          target: schema.adminUsers.userId,
          set: { lastLoginAt: new Date(), email: user.email, ...(role ? { role } : {}) },
        });
    },
  },
});

/**
 * auth() en gång per sidvisning: layouten, sidan och requireCurrentAdmin
 * delar samma resultat i stället för att slå upp sessionen var för sig.
 */
export const currentSession = cache(() => auth());
