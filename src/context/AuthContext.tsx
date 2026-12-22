import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import { supabase, toCamel, setCurrentTenantId } from "../lib/supabase";
import { adminSupabase } from "../lib/adminSupabase";
import { logAudit } from "../lib/auditLogger";
import type { StaffRecord } from "../pages/Staff/types";
import { getCustomAccounts } from "../lib/accountsStore";
import { getStaffRole, ROLE_TO_POSITION, ROLE_TO_DEPARTMENT, CLINICIAN_POSITIONS } from "../pages/Staff/data";
import { normalizeRole } from "../lib/roles";
import type { User } from "../lib/types";

interface AuthContextType {
  user: User | null;
  login: (email: string, password: string, tenantId?: string) => Promise<void>;
  logout: () => Promise<void>;
  loading: boolean;
  refreshUser: () => Promise<void>;
}

const DEFAULT_ACCOUNTS: Record<string, { name: string; role: string }> = {
  "admin@icare.com": { name: "Super Admin", role: "SuperAdmin" },
  "demo@icare.com": { name: "Demo User", role: "HospitalAdmin" },
  "alice@icare.com": { name: "Dr. Alice Smith", role: "Doctor" },
  "bob@icare.com": { name: "Dr. Bob Wilson", role: "Doctor" },
  "jane@icare.com": { name: "Nurse Jane", role: "Nurse" },
  "sam@icare.com": { name: "Sam Lab", role: "LabTechnician" },
  "phil@icare.com": { name: "Phil Pharmacist", role: "Pharmacist" },
};

const AuthContext = createContext<AuthContextType | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchProfile = useCallback(async (userId: string, authUser?: { email?: string; user_metadata?: { full_name?: string; role?: string } }) => {
    const { data, error } = await adminSupabase
      .from("users")
      .select("*")
      .eq("id", userId)
      .single();

    if (data && !error) {
      const userData = toCamel(data) as unknown as User;
      userData.role = normalizeRole(userData.role) || "Admin";
      setUser(userData);
      if (data.tenant_id) setCurrentTenantId(data.tenant_id);
    } else if (authUser) {
      const { data: staffRow } = await (supabase.from("staff") as any)
        .select("name, position")
        .eq("auth_user_id", userId)
        .maybeSingle();

      if (staffRow) {
        const role = normalizeRole(authUser.user_metadata?.role) || normalizeRole(getStaffRole({ position: staffRow.position })) || "Admin";
        setUser({
          id: userId,
          email: authUser.email || "",
          fullName: staffRow.name || authUser.email?.split("@")[0] || "User",
          role,
          status: "active",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      } else {
        const role = normalizeRole(authUser.user_metadata?.role) || "Admin";
        setUser({
          id: userId,
          email: authUser.email || "",
          fullName: authUser.user_metadata?.full_name || authUser.email?.split("@")[0] || "User",
          role,
          status: "active",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      }
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session?.user) {
        fetchProfile(session.user.id, session.user);
      } else {
        setLoading(false);
      }
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.user) {
        fetchProfile(session.user.id, session.user);
      } else {
        setUser(null);
        setLoading(false);
      }
    });

    return () => subscription.unsubscribe();
  }, [fetchProfile]);

  const login = async (email: string, password: string, tenantId?: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });

    const handlePostAuth = async (userId: string, authUser: any) => {
      if (tenantId) {
        const { data: profile } = await adminSupabase
          .from("users")
          .select("tenant_id")
          .eq("id", userId)
          .maybeSingle();

        if (profile && profile.tenant_id && profile.tenant_id !== tenantId) {
          await supabase.auth.signOut();
          throw new Error("Invalid credentials for this workspace");
        }

        if (profile && !profile.tenant_id) {
          await adminSupabase
            .from("users")
            .update({ tenant_id: tenantId })
            .eq("id", userId);
        }
      }

      if (tenantId) setCurrentTenantId(tenantId);
      await fetchProfile(userId, authUser);
      logAudit("Logged in", "User", userId);
    };

    const ensureStaffRecord = async (userId: string) => {
      if (tenantId) setCurrentTenantId(tenantId);

      const { data: existing } = await (adminSupabase.from("staff") as any)
        .select("staff_id")
        .eq("email", email)
        .maybeSingle();

      if (existing) {
        await (adminSupabase.from("staff") as any)
          .update({ auth_user_id: userId })
          .eq("staff_id", existing.staff_id);
        return;
      }

      const account = { ...DEFAULT_ACCOUNTS, ...getCustomAccounts() }[email.toLowerCase()];
      if (!account) return;

      const role = normalizeRole(account.role) || "Admin";
      const position = ROLE_TO_POSITION[role] || "Hospital Administration";
      const department = ROLE_TO_DEPARTMENT[role] || "Administrative";
      const isClinician = CLINICIAN_POSITIONS.includes(position);
      const staffId = `AUTO-${Date.now().toString(36).toUpperCase()}`;

      await (adminSupabase.from("staff") as any).insert({
        staff_id: staffId,
        name: account.name,
        position,
        department,
        availability_status: "Active",
        is_clinician: isClinician,
        gender: "",
        address: "",
        email,
        phone: "",
        can_login: true,
        password: "",
        profile_picture: "",
        auth_user_id: userId,
      });
    };

    if (error?.message?.includes("Invalid login credentials")) {
      const knownAccount = { ...DEFAULT_ACCOUNTS, ...getCustomAccounts() }[email.toLowerCase()];
      let account = knownAccount;

      if (!account) {
        try {
          const staffRecords: StaffRecord[] = JSON.parse(
            localStorage.getItem("icare-staff-records") || "[]"
          );
          const match = staffRecords.find(
            (r) =>
              r.email?.toLowerCase() === email.toLowerCase() &&
              r.password === password &&
              r.canLogin
          );
          if (match) {
            const role = normalizeRole(match.role) || getStaffRole(match);
            account = { name: match.name, role };
          }
        } catch {
          // staff records missing or corrupted
        }
      }

      if (!account) {
        throw new Error("No account found for this email. Please check the email or contact your administrator.");
      }

      // Auto-provision only known/default/staff-matched accounts that don't exist in Supabase Auth yet.
      const { error: signUpError, data: signUpData } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { full_name: account.name, role: normalizeRole(account.role) || "Admin" },
        },
      });

      if (signUpError) {
        const msg = (signUpError.message || "").toLowerCase();
        if (msg.includes("already registered") || msg.includes("already exists")) {
          throw new Error("Incorrect password. Please try again, or contact your administrator to reset your password.");
        }
        if (msg.includes("password")) {
          throw new Error(`Password error: ${signUpError.message}`);
        }
        throw new Error(`Unable to sign in: ${signUpError.message}`);
      }

      if (signUpData?.session) {
        await ensureStaffRecord(signUpData.session.user.id);
        await handlePostAuth(signUpData.session.user.id, signUpData.session.user);
        return;
      }

      // Signup succeeded but no session (usually email confirmation is enabled).
      const { error: loginError } = await supabase.auth.signInWithPassword({ email, password });
      if (loginError) {
        const msg = (loginError.message || "").toLowerCase();
        if (msg.includes("email not confirmed")) {
          throw new Error("Email not confirmed. Please confirm your email in Supabase Auth settings or disable email confirmation.");
        }
        throw new Error(loginError.message || "Unable to sign in. Please try again.");
      }

      const { data } = await supabase.auth.getSession();
      if (data.session?.user) {
        await ensureStaffRecord(data.session.user.id);
        await handlePostAuth(data.session.user.id, data.session.user);
      }
      return;
    } else if (error) {
      const msg = (error.message || "").toLowerCase();
      if (msg.includes("email not confirmed")) {
        throw new Error("Email not confirmed. Please confirm your email or contact your administrator.");
      }
      if (msg.includes("too many requests") || msg.includes("rate limit")) {
        throw new Error("Too many login attempts. Please wait a moment and try again.");
      }
      throw new Error(error.message || "Unable to sign in. Please try again.");
    }

    const { data } = await supabase.auth.getSession();
    if (data.session?.user) {
      await handlePostAuth(data.session.user.id, data.session.user);
    }
  };

  const logout = async () => {
    logAudit("Logged out", "User", user?.id);
    setCurrentTenantId(null);
    await supabase.auth.signOut();
    setUser(null);
  };

  const refreshUser = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.user) {
      await fetchProfile(session.user.id, session.user);
    }
  }, [fetchProfile]);

  return (
    <AuthContext.Provider value={{ user, login, logout, loading, refreshUser }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
};
