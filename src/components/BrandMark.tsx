import React from "react";

interface BrandMarkProps {
  className?: string;
}

export const BrandMark: React.FC<BrandMarkProps> = ({ className = "w-7 h-7" }) => {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="vinxa-mark-bg" x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4F46E5" />
          <stop offset="100%" stopColor="#312E81" />
        </linearGradient>
        <linearGradient id="vinxa-mark-wave" x1="16" y1="18" x2="48" y2="46" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#C7D2FE" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill="url(#vinxa-mark-bg)" />
      <rect x="2" y="2" width="60" height="60" rx="14" stroke="#818CF8" strokeOpacity="0.35" strokeWidth="1.5" />
      <path
        d="M17 21L28.5 44.5C29.7 46.9 33.1 46.9 34.3 44.5L47 19"
        stroke="url(#vinxa-mark-wave)"
        strokeWidth="5.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x="29.2" y="16" width="4.4" height="14" rx="2.2" fill="#FFFFFF" />
      <circle cx="47.5" cy="18.5" r="4" fill="#34D399" />
    </svg>
  );
};
