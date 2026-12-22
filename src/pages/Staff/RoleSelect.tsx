import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  ROLE_VALUES,
  SELECTABLE_ROLES,
  ROLE_LABELS,
  normalizeRole,
  type RoleName,
} from "@/src/lib/roles";

interface RoleSelectProps {
  value: string;
  onValueChange: (role: RoleName) => void;
  id?: string;
  className?: string;
  disabled?: boolean;
  container?: HTMLElement | null;
}

/** Selectable system role picker. `SuperAdmin` is only shown if already selected. */
export default function RoleSelect({ value, onValueChange, id, className, disabled, container }: RoleSelectProps) {
  const normalized = normalizeRole(value) || "Admin";
  const options = normalized === "SuperAdmin" ? ROLE_VALUES : SELECTABLE_ROLES;

  return (
    <Select
      value={normalized}
      onValueChange={(v) => {
        const role = normalizeRole(v);
        if (role) onValueChange(role);
      }}
      disabled={disabled}
    >
      <SelectTrigger className={className || "w-full h-10"} id={id}>
        <SelectValue placeholder="Select role..." />
      </SelectTrigger>
      <SelectContent container={container}>
        {options.map((role) => (
          <SelectItem key={role} value={role}>{ROLE_LABELS[role]}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
