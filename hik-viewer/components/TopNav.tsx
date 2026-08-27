"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const links = [
  { href: "/", label: "Attendance" },
  { href: "/punches", label: "Events" },
  { href: "/staff", label: "Staff" },
  { href: "/departments", label: "Departments" },
  { href: "/attendance-rules", label: "Rules" },
  { href: "/reports", label: "Reports" },
  { href: "/device", label: "Terminal" },
];

export function TopNav() {
  const pathname = usePathname();

  return (
    <header className="w-full border-b border-black/[.08] bg-white dark:border-white/[.145] dark:bg-black">
      <nav className="mx-auto flex w-full max-w-4xl flex-wrap items-center gap-1 px-6 py-3">
        {links.map((link) => {
          const active = pathname === link.href;
          return (
            <Link
              key={link.href}
              href={link.href}
              className={
                active
                  ? "rounded-md bg-black px-3 py-1.5 text-sm font-medium text-white dark:bg-white dark:text-black"
                  : "rounded-md px-3 py-1.5 text-sm font-medium text-zinc-600 hover:bg-black/[.05] dark:text-zinc-400 dark:hover:bg-white/[.08]"
              }
            >
              {link.label}
            </Link>
          );
        })}
      </nav>
    </header>
  );
}
