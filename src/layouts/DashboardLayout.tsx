import React, { useState, useEffect, useRef, useMemo } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { motion } from "motion/react";
import { useAuth } from "../context/AuthContext";
import { useGlobalSettings } from "../context/GlobalSettingsContext";
import { supabase } from "@/src/lib/supabase";
import { adminSupabase } from "@/src/lib/adminSupabase";
import {
  LayoutDashboard,
  Users,
  Calendar,
  ClipboardList,
  CreditCard,
  FlaskConical,
  Pill,
  Bed,
  UserPlus,
  BarChart3,
  Settings,
  LogOut,
  Search,
  ChevronDown,
  X,
  Scan,
  Calculator,
  MessageSquare,
  Lock,
  User,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import NotificationBell from "@/src/components/NotificationBell";
import BottomNav from "@/src/components/BottomNav";

import { useBranch, ALL_BRANCHES } from "@/src/context/BranchContext";
import {
  getUserInitials,
  getUserPictureKey,
  getCachedProfilePicture,
  subscribeToProfilePictureChanges,
  writeCachedProfilePicture,
} from "@/src/lib/profilePicture";

const navEntrance = {
  hidden: { opacity: 0, y: 8 },
  visible: (index = 0) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.22, ease: "easeOut", delay: Math.min(index * 0.025, 0.18) },
  }),
};

const SidebarItem = ({ icon: Icon, label, href, active, onClick, animationIndex = 0 }: any) => (
  <motion.div initial="hidden" animate="visible" variants={navEntrance} custom={animationIndex}>
    <Link
      to={href}
      onClick={onClick}
      className={cn(
        "flex items-center gap-3 px-3 py-2 rounded-md transition-all text-sm font-medium",
        active
          ? "bg-blue-50 text-blue-700 border-r-2 border-blue-500 shadow-sm"
          : "text-slate-600 hover:bg-blue-50/40 hover:text-blue-600"
      )}
    >
      {Icon && <Icon className="w-5 h-5" strokeWidth={2} />}
      <span>{label}</span>
    </Link>
  </motion.div>
);

const SidebarGroup = ({ icon: Icon, label, children, currentPath, isOpen, onToggle, animationIndex = 0 }: any) => {
  const isChildActive = (href: string) => {
    if (currentPath === href) return true;
    if (currentPath.startsWith(href + "/")) {
      const moreSpecific = children.find(
        (c: any) => c.href !== href && currentPath.startsWith(c.href)
      );
      return !moreSpecific;
    }
    return false;
  };
  return (
    <motion.div initial="hidden" animate="visible" variants={navEntrance} custom={animationIndex}>
      <button
        onClick={onToggle}
        className={cn(
          "flex items-center gap-3 px-3 py-2 rounded-md transition-all text-sm font-medium w-full text-left",
          "text-slate-600 hover:bg-blue-50/40 hover:text-blue-600"
        )}
      >
        {Icon && <Icon className="w-5 h-5 shrink-0" strokeWidth={2} />}
        <span className="flex-1">{label}</span>
        <ChevronDown className={cn("w-4 h-4 transition-transform shrink-0", isOpen && "rotate-180")} />
      </button>
      {isOpen && (
        <div className="ml-3 mt-0.5 space-y-0.5 border-l border-blue-200 pl-3">
          {children.map((child: any, childIndex: number) => (
            <SidebarItem
              key={child.href}
              href={child.href}
              label={child.label}
              active={isChildActive(child.href)}
              animationIndex={childIndex}
            />
          ))}
        </div>
      )}
    </motion.div>
  );
};

const DashboardLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { canWrite, currentBranchId, multiBranchEnabled } = useBranch();
  const allBranchesReadOnly = multiBranchEnabled && !canWrite && currentBranchId === ALL_BRANCHES;
  const { user, logout } = useAuth();
  const { settings } = useGlobalSettings();
  const location = useLocation();
  const navigate = useNavigate();
  const { hospital_slug } = useParams();
  const p = (path: string) => hospital_slug ? `/${hospital_slug}${path}` : path;
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<any[]>([]);

  const openPatient = (patientId: string) => {
    if (!patientId) return;
    navigate(p(`/patients/${patientId}`));
    setSearchQuery("");
    setSearchResults([]);
  };
  const [searching, setSearching] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);
  const [currentTime, setCurrentTime] = useState(new Date());
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const userPictureKey = getUserPictureKey(user);
  const [profilePic, setProfilePic] = useState("");

  useEffect(() => {
    setProfilePic(getCachedProfilePicture(userPictureKey));
  }, [userPictureKey]);

  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
        setSearchResults([]);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    if (!searchQuery.trim()) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const { data } = await supabase
          .from("patients")
          .select("id, patient_id, first_name, last_name, phone")
          .or(`first_name.ilike.%${searchQuery}%,last_name.ilike.%${searchQuery}%,patient_id.ilike.%${searchQuery}%,phone.ilike.%${searchQuery}%`)
          .limit(8);
        setSearchResults(data || []);
      } catch {
        setSearchResults([]);
      } finally {
        setSearching(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const navItems = useMemo(() => {
    const all: any[] = [
      { icon: LayoutDashboard, label: "Dashboard", href: p("/dashboard") },
      { icon: Calendar, label: "Appointments", href: p("/appointments") },
      { icon: MessageSquare, label: "Messages", href: p("/messages") },
      { icon: Users, label: "Patients", children: [
        { label: "All Patients", href: p("/patients") },
        { label: "Individual", href: p("/patients/individual") },
        { label: "Family", href: p("/patients/family") },
        { label: "Corporate", href: p("/patients/corporate") },
        { label: "HMO", href: p("/patients/hmo") },
      ]},
      { icon: ClipboardList, label: "Consultations", children: [
        { label: "Vital Signs", href: p("/consultations/vitals") },
        { label: "Clinical Workspace", href: p("/consultations") },
      ]},
      { icon: FlaskConical, label: "Laboratory", href: p("/laboratory") },
      { icon: Scan, label: "Radiology", href: p("/radiology") },
      { icon: Pill, label: "Pharmacy", children: [
        { label: "Prescription", href: p("/pharmacy/prescriptions") },
        { label: "Dispensing Log", href: p("/pharmacy/dispensing-log") },
        { label: "Inventory", href: p("/pharmacy/inventory") },
        { label: "Analytics", href: p("/pharmacy/analytics") },
      ]},
      { icon: Bed, label: "Inpatient", href: p("/inpatient") },
      { icon: CreditCard, label: "Billing", href: p("/billing") },
      { icon: Calculator, label: "Accounting", children: [
        { label: "Hub", href: p("/accounting") },
        { label: "Registries", href: p("/accounting/registries") },
        { label: "General Ledger", href: p("/accounting/ledger") },
        { label: "Banks", href: p("/accounting/banks") },
        { label: "Reports", href: p("/accounting/reports") },
      ]},
      { icon: UserPlus, label: "Staff", href: p("/staff") },
      { icon: BarChart3, label: "Reports", children: [
        { label: "Analytics Hub", href: p("/reports") },
        { label: "Clinical", href: p("/reports/clinical") },
        { label: "Revenue", href: p("/reports/revenue") },
        { label: "Service Type Revenue", href: p("/reports/revenue-by-service-type") },
        { label: "Referrals", href: p("/reports/referrals") },
      ]},
      { icon: Settings, label: "System Settings", href: p("/settings") },
    ];

    if (!user?.role) return all;

    const matrix = settings.rbacMatrix;
    const roleKey = user.role as keyof typeof matrix;
    const perm = matrix[roleKey];
    if (!perm) return [];

    const baseRoutes = perm.allowedRoutes;
    const overrides = settings.staffRouteOverrides?.[user.id] || [];
    const effectiveRoutes = [...baseRoutes, ...overrides];

    const routeAllowed = (href: string) => {
      const unprefixed = href.replace(/^\/[^\/]+/, "");
      if (unprefixed === "/messages" || unprefixed.startsWith("/messages/")) return true;
      return effectiveRoutes.some((r: string) => unprefixed === r || unprefixed.startsWith(r + "/"));
    };

    return all.filter((item: any) => {
      if (item.children) {
        return item.children.some((c: any) => routeAllowed(c.href));
      }
      return routeAllowed(item.href);
    });
  }, [user?.role, hospital_slug, settings.rbacMatrix, settings.staffRouteOverrides]);

  const [expandedGroup, setExpandedGroup] = useState<string | null>(() => {
    const activeGroup = navItems.find((item: any) =>
      item.children?.some((c: any) =>
        c.href === "/" ? location.pathname === "/" : location.pathname.startsWith(c.href)
      )
    );
    return activeGroup?.label || null;
  });

  useEffect(() => {
    if (expandedGroup === null) {
      const activeGroup = navItems.find((item: any) =>
        item.children?.some((c: any) =>
          c.href === "/" ? location.pathname === "/" : location.pathname.startsWith(c.href)
        )
      );
      if (activeGroup) setExpandedGroup(activeGroup.label);
    }
  }, [location.pathname]);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  useEffect(
    () => subscribeToProfilePictureChanges(userPictureKey, setProfilePic),
    [userPictureKey]
  );

  useEffect(() => {
    if (!user?.id && !user?.email) return;
    let cancelled = false;
    (async () => {
      try {
        let row: any = null;
        if (user?.id) {
          const { data } = await (adminSupabase as any)
            .from("staff")
            .select("profile_picture")
            .eq("auth_user_id", user.id)
            .maybeSingle();
          row = data;
        }
        if (!row?.profile_picture && user?.email) {
          const { data } = await (adminSupabase as any)
            .from("staff")
            .select("profile_picture")
            .eq("email", user.email)
            .maybeSingle();
          row = data || row;
        }
        const pic = row?.profile_picture || "";
        if (!cancelled) {
          setProfilePic(pic);
          writeCachedProfilePicture(userPictureKey, pic);
        }
      } catch {
        // per-user cache fallback already applied
      }
    })();
    return () => { cancelled = true; };
  }, [user?.id, user?.email, userPictureKey]);

  return (
    <div className="flex h-screen bg-slate-50 font-sans text-slate-900 overflow-hidden">
      {/* Sidebar */}
      <aside className="w-64 bg-white border-r border-blue-100 flex flex-col hidden md:flex">
        <div className="p-6 flex items-center border-b border-blue-100">
                <img src="/logo.png" alt="iCare" className="h-9 w-auto" />
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4 scrollbar-hide">
          <nav className="space-y-1">
            {navItems.map((item: any, index: number) =>
              item.children ? (
                <SidebarGroup
                  key={item.label}
                  icon={item.icon}
                  label={item.label}
                  children={item.children}
                  currentPath={location.pathname}
                  isOpen={expandedGroup === item.label}
                  onToggle={() => setExpandedGroup(expandedGroup === item.label ? null : item.label)}
                  animationIndex={index}
                />
              ) : (
                <SidebarItem
                  key={item.href}
                  {...item}
                  active={item.href === "/" ? location.pathname === "/" : location.pathname.startsWith(item.href)}
                  onClick={() => setExpandedGroup(null)}
                  animationIndex={index}
                />
              )
            )}
          </nav>
        </div>

                <div className="p-4 border-t border-blue-100 bg-blue-50/20">
          <Link to={p("/profile")} className="flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-white hover:shadow-sm transition-all group">
            <Avatar className="h-9 w-9 border border-slate-200 group-hover:border-sky-200 overflow-hidden">
              {profilePic ? (
                <img src={profilePic} alt="" className="w-full h-full object-cover" />
              ) : (
                <AvatarFallback className="bg-white text-sky-600 text-xs font-bold">
                  {getUserInitials(user?.fullName) || <User className="w-4 h-4 text-sky-500" />}
                </AvatarFallback>
              )}
            </Avatar>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-semibold text-slate-900 truncate">{user?.fullName}</p>
              <p className="text-[10px] text-slate-500 truncate uppercase tracking-wider">{user?.role}</p>
            </div>
          </Link>
          
          <Button
            variant="ghost"
            size="sm"
            className="w-full justify-start gap-2 text-red-500 hover:text-red-600 hover:bg-red-50 text-xs h-8 mt-4"
            onClick={logout}
          >
            <LogOut className="w-3.5 h-3.5" />
            Logout
          </Button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col min-w-0">
        {/* Top Header */}
        <header className="h-auto min-h-16 bg-white border-b border-blue-100 flex flex-wrap items-center justify-between gap-2 px-4 sm:px-8 py-2 sm:py-0 shrink-0">
          <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
            <SheetContent side="left" className="w-72 p-0 flex flex-col">
                <div className="p-6 flex items-center border-b border-blue-100">
          <img src="/logo.png" alt="iCare" className="h-9 w-auto" />
                </div>
                <div className="flex-1 overflow-y-auto px-4 py-4">
                  <nav className="space-y-1">
                    {navItems.map((item: any, index: number) =>
                      item.children ? (
                        <SidebarGroup
                          key={item.label}
                          icon={item.icon}
                          label={item.label}
                          children={item.children}
                          currentPath={location.pathname}
                          isOpen={expandedGroup === item.label}
                          onToggle={() => setExpandedGroup(expandedGroup === item.label ? null : item.label)}
                          animationIndex={index}
                        />
                      ) : (
                        <SidebarItem
                          key={item.href}
                          {...item}
                          active={item.href === "/" ? location.pathname === "/" : location.pathname.startsWith(item.href)}
                          onClick={() => setExpandedGroup(null)}
                          animationIndex={index}
                        />
                      )
                    )}
                  </nav>
                </div>
        <div className="p-4 border-t border-blue-100 bg-blue-50/20">
                  <Link
                    to={p("/profile")}
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-white hover:shadow-sm transition-all group"
                  >
            <Avatar className="h-9 w-9 border border-slate-200 group-hover:border-blue-300 overflow-hidden">
                      {profilePic ? (
                        <img src={profilePic} alt="" className="w-full h-full object-cover" />
                      ) : (
                        <AvatarFallback className="bg-white text-sky-600 text-xs font-bold">
                          {getUserInitials(user?.fullName) || <User className="w-4 h-4 text-sky-500" />}
                        </AvatarFallback>
                      )}
                    </Avatar>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">{user?.fullName}</p>
                      <p className="text-[10px] text-slate-500 truncate uppercase tracking-wider">{user?.role}</p>
                    </div>
                  </Link>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="w-full justify-start gap-2 text-red-500 hover:text-red-600 hover:bg-red-50 text-xs h-8 mt-4"
                    onClick={() => { logout(); setMobileMenuOpen(false); }}
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Logout
                  </Button>
                </div>
              </SheetContent>
            </Sheet>

          <div className="relative flex-1 min-w-0 sm:max-w-xs" ref={searchRef}>
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 z-10" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") { setSearchQuery(""); setSearchResults([]); (e.target as HTMLInputElement).blur(); }
                if (e.key === "Enter" && searchResults.length > 0) {
                  e.preventDefault();
                  openPatient(searchResults[0].id);
                }
              }}
              placeholder="Search patients..."
              className="w-full pl-9 pr-10 py-1.5 text-sm bg-slate-100 border-none rounded-full focus:ring-2 focus:ring-blue-400 transition-all outline-none"
            />
            {searchQuery.trim() && (
              <button
                onClick={() => { setSearchQuery(""); setSearchResults([]); }}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 z-10"
              >
                <X className="w-4 h-4" />
              </button>
            )}
            {searchQuery.trim() && (
              <div className="absolute top-full mt-2 left-0 w-80 max-w-[85vw] bg-white rounded-xl border border-slate-200 shadow-lg z-50 overflow-hidden" onClick={(e) => e.stopPropagation()}>
                {searching ? (
                  <div className="p-4 text-center text-sm text-slate-400">Searching...</div>
                ) : searchResults.length === 0 ? (
                  <div className="p-4 text-center text-sm text-slate-400">No results found</div>
                ) : (
                  <div className="py-2">
                    <div className="px-4 py-1 text-[10px] font-bold uppercase text-slate-400 tracking-wider">Patients</div>
                    {searchResults.map((r: any) => (
                      <button
                        key={r.id}
                        className="w-full px-4 py-2 text-left text-sm hover:bg-slate-50 flex items-center justify-between"
                        onClick={() => openPatient(r.id)}
                      >
                        <span className="font-medium text-slate-900">{r.first_name} {r.last_name}</span>
                        <span className="text-xs text-slate-400 font-mono">{r.patient_id}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-3 sm:gap-6 shrink-0">
            <NotificationBell />
            <span className="hidden md:inline text-xs text-slate-500 whitespace-nowrap">
              {currentTime.toLocaleDateString()} {currentTime.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
            </span>
          </div>
        </header>

        {/* Content Area */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-8 focus:outline-none">
          <div className="max-w-full mx-auto space-y-6             pb-20 md:pb-12">
            {allBranchesReadOnly && (
              <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                <Lock className="w-4 h-4 shrink-0" />
                All Branches is a read-only overview. Select a specific branch to make changes.
              </div>
            )}
            {children}
          </div>
        </div>

        {/* Footer */}
        <footer className="h-8 bg-blue-50/40 border-t border-blue-100 px-8 flex items-center justify-between text-[10px] text-slate-500 shrink-0">
          <div className="flex gap-4">
            <motion.span initial="hidden" animate="visible" variants={navEntrance} custom={0}>
              System Status: <span className="text-green-600 font-semibold">Operational</span>
            </motion.span>
            <motion.span initial="hidden" animate="visible" variants={navEntrance} custom={1}>
              Server Load: 12%
            </motion.span>
          </div>
          <motion.div initial="hidden" animate="visible" variants={navEntrance} custom={2}>
            © {new Date().getFullYear()} iCare HIMS. Enterprise v2.4.1
          </motion.div>
        </footer>
      </main>
      <BottomNav onMoreClick={() => setMobileMenuOpen(true)} />
    </div>
  );
};

export default DashboardLayout;
