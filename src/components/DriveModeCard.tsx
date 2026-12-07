import React from 'react';
import { Car, ChevronRight } from 'lucide-react';

export const DriveModeCard: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="w-full p-4 rounded-2xl border border-teal-300/40 bg-gradient-to-r from-teal-500/15 to-cyan-500/10 text-left flex items-center justify-between gap-3 hover:from-teal-500/25"
  >
    <div className="flex items-center gap-3">
      <div className="w-10 h-10 rounded-xl bg-teal-500/20 flex items-center justify-center">
        <Car className="w-5 h-5 text-teal-600 dark:text-teal-300" />
      </div>
      <div>
        <div className="text-sm font-extrabold text-slate-900 dark:text-white">Tryb Samochodowy</div>
        <div className="text-[11px] text-slate-500 dark:text-slate-400">
          Jedziesz? Ćwicz mówienie hands-free — lektor pyta, Ty odpowiadasz.
        </div>
      </div>
    </div>
    <ChevronRight className="w-4 h-4 text-teal-600 dark:text-teal-300" />
  </button>
);
