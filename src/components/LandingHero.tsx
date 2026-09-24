import React, { useState } from 'react';
import {
  Users,
  ShoppingBag,
  ShieldCheck,
  Sparkles,
  ArrowRight,
  CheckCircle2,
  PackageCheck,
  HeartHandshake,
  Lock,
  KeyRound
} from 'lucide-react';
import { signInWithPopup } from 'firebase/auth';
import { auth, googleProvider } from '../lib/firebase';
import { RoleAuthModal } from './RoleAuthModal';

interface LandingHeroProps {
  onSelectRole: (role: 'shg' | 'buyer' | 'admin', userEmail?: string) => void;
}

export const LandingHero: React.FC<LandingHeroProps> = ({ onSelectRole }) => {
  const [activeModal, setActiveModal] = useState<'shg' | 'buyer' | 'admin' | null>(null);
  const [adminUsername, setAdminUsername] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminError, setAdminError] = useState('');
  const [authLoading, setAuthLoading] = useState(false);

  const handleAdminSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    const username = adminUsername.trim();
    const password = adminPassword.trim();

    if (!username) {
      setAdminError('Please enter the admin username.');
      return;
    }

    if (!password) {
      setAdminError('Please enter the admin password.');
      return;
    }

    if (username === 'admin' && password === 'admin123') {
      setAdminError('');
      setActiveModal(null);
      onSelectRole('admin');
    } else {
      setAdminError('Invalid credentials. Use username: admin and password: admin123');
    }
  };

  const handleGoogleAuth = async (role: 'shg' | 'buyer') => {
    setAuthLoading(true);
    try {
      const res = await signInWithPopup(auth, googleProvider);
      setAuthLoading(false);
      setActiveModal(null);
      onSelectRole(role, res.user.email || undefined);
    } catch (err: any) {
      console.warn('Google sign-in popup error (fallback to direct session):', err);
      setAuthLoading(false);
      setActiveModal(null);
      const email = role === 'shg' ? 'shg.leader@hunarsetu.org' : 'shopper@hunarsetu.org';
      onSelectRole(role, email);
    }
  };

  return (
  <main className="min-h-screen bg-[#f7faf8] text-[#10201c] overflow-hidden">

    {/* =====================================================
        NAVBAR
    ===================================================== */}

    <nav className="hs-nav sticky top-0 z-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="h-[76px] flex items-center justify-between">

          {/* Logo */}
          <div className="flex items-center gap-3">

            <div className="hs-logo">
              HS
            </div>

            <div>
              <div className="text-lg font-extrabold tracking-tight">
                Hunar<span className="text-teal-700">Setu</span>
              </div>

              <div className="hidden sm:block text-[10px] uppercase tracking-[0.16em] text-slate-500 font-semibold">
                Skills → Markets → Income
              </div>
            </div>

          </div>

          {/* Navigation */}
          <div className="hidden lg:flex items-center gap-8 text-sm font-semibold text-slate-600">

            <a
              href="#about"
              className="hover:text-teal-700 transition-colors"
            >
              About
            </a>

            <a
              href="#how-it-works"
              className="hover:text-teal-700 transition-colors"
            >
              How it works
            </a>

            <a
              href="#roles"
              className="hover:text-teal-700 transition-colors"
            >
              Portals
            </a>

          </div>

          {/* Login */}
          <div className="flex items-center gap-2">

            <button
              onClick={() => setActiveModal("shg")}
              className="hidden sm:flex hs-btn hs-btn-soft text-xs"
            >
              <Users className="w-4 h-4" />
              SHG Login
            </button>

            <button
              onClick={() => setActiveModal("buyer")}
              className="hs-btn hs-btn-dark text-xs"
            >
              <ShoppingBag className="w-4 h-4" />
              <span className="hidden sm:inline">
                Buyer
              </span>
            </button>

          </div>

        </div>
      </div>
    </nav>


    {/* =====================================================
        HERO
    ===================================================== */}

    <section
      id="about"
      className="relative hs-grid-bg overflow-hidden"
    >

      <div className="hs-hero-glow left-[-180px] top-[-80px]" />
      <div className="hs-hero-glow right-[-160px] bottom-[-160px]" />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-16 pb-20 lg:pt-24 lg:pb-28">

        <div className="grid lg:grid-cols-12 gap-12 lg:gap-16 items-center">

          {/* LEFT */}

          <div className="lg:col-span-7 relative z-10 hs-fade-up">

            <div className="hs-badge hs-badge-green mb-6">
              <Sparkles className="w-3.5 h-3.5" />
              EMPOWERING RURAL WOMEN
            </div>

            <h1 className="text-5xl sm:text-6xl lg:text-[76px] leading-[0.98] font-black tracking-[-0.045em]">

              Skill into

              <span className="block hs-gradient-text">
                opportunity.
              </span>

              <span className="block text-slate-900">
                Opportunity into income.
              </span>

            </h1>

            <p className="mt-7 max-w-2xl text-lg sm:text-xl leading-relaxed text-slate-600">

              Hunar-Setu connects rural women and Self-Help Groups
              with <strong className="text-slate-900">market-ready training,
              bulk buyers and digital commerce</strong> — all through
              one connected platform.

            </p>

            {/* CTA */}

            <div
              id="roles"
              className="mt-9 flex flex-col sm:flex-row gap-3"
            >

              <button
                onClick={() => setActiveModal("shg")}
                className="hs-btn hs-btn-primary min-h-[52px] px-6"
              >
                <Users className="w-5 h-5" />

                Join as SHG

                <ArrowRight className="w-4 h-4" />
              </button>

              <button
                onClick={() => setActiveModal("buyer")}
                className="hs-btn hs-btn-dark min-h-[52px] px-6"
              >
                <ShoppingBag className="w-5 h-5" />

                Explore marketplace

                <ArrowRight className="w-4 h-4" />
              </button>

              <button
                onClick={() => setActiveModal("admin")}
                className="hs-btn bg-white border border-slate-200 text-slate-700 min-h-[52px]"
              >
                <ShieldCheck className="w-5 h-5 text-teal-700" />
                Admin
              </button>

            </div>

            {/* TRUST */}

            <div className="mt-10 flex flex-wrap gap-x-7 gap-y-3 text-sm text-slate-500">

              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-teal-600" />
                Verified SHGs
              </div>

              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-teal-600" />
                Direct buyers
              </div>

              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-teal-600" />
                Skill learning
              </div>

            </div>

          </div>


          {/* RIGHT VISUAL */}

          <div className="lg:col-span-5 relative">

            <div className="relative">

              {/* Decorative card */}

              <div className="absolute -top-6 -right-5 z-20 hs-glass rounded-2xl px-4 py-3 shadow-xl hs-float">

                <div className="flex items-center gap-3">

                  <div className="w-10 h-10 rounded-xl bg-amber-100 flex items-center justify-center">
                    <PackageCheck className="w-5 h-5 text-amber-700" />
                  </div>

                  <div>
                    <div className="text-xs text-slate-500">
                      Orders connected
                    </div>

                    <div className="font-extrabold text-slate-900">
                      Direct to market
                    </div>
                  </div>

                </div>

              </div>


              {/* Main image */}

              <div className="relative overflow-hidden rounded-[32px] border-[8px] border-white shadow-[0_35px_90px_rgba(15,42,36,0.18)]">

                <img
                  src="https://images.unsplash.com/photo-1607604276583-eef5d076aa5f?w=1200&auto=format&fit=crop&q=85"
                  alt="Rural women artisans"
                  className="hs-image w-full h-[520px] object-cover"
                />

                <div className="absolute inset-0 bg-gradient-to-t from-[#10201c]/85 via-transparent to-transparent" />

                <div className="absolute bottom-0 left-0 right-0 p-7 text-white">

                  <div className="text-xs uppercase tracking-[0.18em] text-teal-200 font-bold">
                    HUNAR SETU
                  </div>

                  <h2 className="text-2xl font-extrabold mt-2">
                    From local talent to national markets.
                  </h2>

                  <p className="text-sm text-white/70 mt-2 max-w-md">
                    Training, production and market access —
                    connected in one ecosystem.
                  </p>

                </div>

              </div>


              {/* Floating metric */}

              <div className="absolute -bottom-7 -left-6 z-20 hs-glass rounded-2xl px-5 py-4 shadow-xl">

                <div className="flex items-center gap-3">

                  <div className="w-11 h-11 rounded-full bg-teal-100 flex items-center justify-center">
                    <HeartHandshake className="w-5 h-5 text-teal-700" />
                  </div>

                  <div>
                    <div className="text-xl font-black text-slate-900">
                      SHG → Buyer
                    </div>

                    <div className="text-xs text-slate-500">
                      One connected journey
                    </div>
                  </div>

                </div>

              </div>

            </div>

          </div>

        </div>

      </div>

    </section>


    {/* =====================================================
        VALUE STRIP
    ===================================================== */}

    <section className="relative z-20 -mt-5">

      <div className="max-w-6xl mx-auto px-4 sm:px-6">

        <div className="hs-card bg-white grid grid-cols-2 md:grid-cols-4 overflow-hidden">

          <div className="p-6 border-b md:border-b-0 md:border-r border-slate-100">
            <div className="text-2xl font-black text-teal-700">
              01
            </div>
            <div className="mt-2 font-bold text-slate-900">
              Learn
            </div>
            <div className="text-xs text-slate-500 mt-1">
              Market-oriented skills
            </div>
          </div>

          <div className="p-6 border-b md:border-b-0 md:border-r border-slate-100">
            <div className="text-2xl font-black text-teal-700">
              02
            </div>
            <div className="mt-2 font-bold text-slate-900">
              Create
            </div>
            <div className="text-xs text-slate-500 mt-1">
              Produce with your SHG
            </div>
          </div>

          <div className="p-6 border-b md:border-b-0 md:border-r border-slate-100">
            <div className="text-2xl font-black text-teal-700">
              03
            </div>
            <div className="mt-2 font-bold text-slate-900">
              Connect
            </div>
            <div className="text-xs text-slate-500 mt-1">
              Meet real buyers
            </div>
          </div>

          <div className="p-6">
            <div className="text-2xl font-black text-amber-600">
              04
            </div>
            <div className="mt-2 font-bold text-slate-900">
              Earn
            </div>
            <div className="text-xs text-slate-500 mt-1">
              Turn orders into income
            </div>
          </div>

        </div>

      </div>

    </section>


    {/* =====================================================
        HOW IT WORKS
    ===================================================== */}

    <section
      id="how-it-works"
      className="hs-section"
    >

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">

        <div className="max-w-2xl mb-12">

          <div className="hs-badge hs-badge-amber mb-4">
            HOW IT WORKS
          </div>

          <h2 className="text-4xl sm:text-5xl font-black tracking-tight">
            One platform.
            <span className="block text-teal-700">
              Three connected journeys.
            </span>
          </h2>

          <p className="mt-4 text-slate-600 leading-relaxed">
            Hunar-Setu connects the people who create,
            the people who buy and the people who manage
            the ecosystem.
          </p>

        </div>


        <div className="grid md:grid-cols-3 gap-6">

          {/* SHG */}

          <div className="hs-card p-7">

            <div className="w-14 h-14 rounded-2xl bg-teal-50 flex items-center justify-center mb-6">
              <Users className="w-7 h-7 text-teal-700" />
            </div>

            <div className="text-xs uppercase tracking-wider font-bold text-teal-700">
              For SHGs
            </div>

            <h3 className="text-2xl font-black mt-2">
              Learn. Produce. Earn.
            </h3>

            <p className="text-sm text-slate-500 mt-3 leading-relaxed">
              Access training, showcase products, receive
              orders and track production from one portal.
            </p>

            <button
              onClick={() => setActiveModal("shg")}
              className="mt-7 hs-btn hs-btn-soft w-full"
            >
              Enter SHG Portal
              <ArrowRight className="w-4 h-4" />
            </button>

          </div>


          {/* BUYER */}

          <div className="hs-card p-7">

            <div className="w-14 h-14 rounded-2xl bg-amber-50 flex items-center justify-center mb-6">
              <ShoppingBag className="w-7 h-7 text-amber-700" />
            </div>

            <div className="text-xs uppercase tracking-wider font-bold text-amber-700">
              For Buyers
            </div>

            <h3 className="text-2xl font-black mt-2">
              Discover authentic products.
            </h3>

            <p className="text-sm text-slate-500 mt-3 leading-relaxed">
              Discover products from verified rural producers
              and place orders directly through the marketplace.
            </p>

            <button
              onClick={() => setActiveModal("buyer")}
              className="mt-7 hs-btn bg-amber-500 hover:bg-amber-600 text-white w-full"
            >
              Explore Marketplace
              <ArrowRight className="w-4 h-4" />
            </button>

          </div>


          {/* ADMIN */}

          <div className="hs-card p-7">

            <div className="w-14 h-14 rounded-2xl bg-slate-100 flex items-center justify-center mb-6">
              <ShieldCheck className="w-7 h-7 text-slate-800" />
            </div>

            <div className="text-xs uppercase tracking-wider font-bold text-slate-500">
              For Operations
            </div>

            <h3 className="text-2xl font-black mt-2">
              Manage the ecosystem.
            </h3>

            <p className="text-sm text-slate-500 mt-3 leading-relaxed">
              Manage products, SHGs, orders, allocations,
              training content and operational workflows.
            </p>

            <button
              onClick={() => setActiveModal("admin")}
              className="mt-7 hs-btn hs-btn-dark w-full"
            >
              Open Admin
              <ShieldCheck className="w-4 h-4" />
            </button>

          </div>

        </div>

      </div>

    </section>


    {/* =====================================================
        FINAL CTA
    ===================================================== */}

    <section className="pb-20">

      <div className="max-w-6xl mx-auto px-4 sm:px-6">

        <div className="relative overflow-hidden rounded-[32px] bg-[#10201c] p-8 sm:p-12 lg:p-16 text-white">

          <div className="absolute w-80 h-80 bg-teal-500/20 rounded-full blur-3xl -right-20 -top-20" />
          <div className="absolute w-60 h-60 bg-amber-400/10 rounded-full blur-3xl -left-20 -bottom-20" />

          <div className="relative max-w-3xl">

            <div className="hs-badge hs-badge-dark">
              HUNAR SETU
            </div>

            <h2 className="mt-5 text-4xl sm:text-5xl font-black tracking-tight">
              The skill already exists.
              <span className="block text-teal-300">
                Let's build the bridge.
              </span>
            </h2>

            <p className="mt-5 text-white/65 leading-relaxed max-w-xl">
              Connect rural talent with skills, production
              opportunities and real markets.
            </p>

            <div className="mt-8 flex flex-col sm:flex-row gap-3">

              <button
                onClick={() => setActiveModal("shg")}
                className="hs-btn bg-white text-[#10201c] hover:bg-teal-50"
              >
                Join as SHG
                <ArrowRight className="w-4 h-4" />
              </button>

              <button
                onClick={() => setActiveModal("buyer")}
                className="hs-btn bg-white/10 border border-white/15 text-white hover:bg-white/15"
              >
                Become a Buyer
                <ShoppingBag className="w-4 h-4" />
              </button>

            </div>

          </div>

        </div>

      </div>

    </section>


    {/* =====================================================
        AUTH MODAL
    ===================================================== */}

    {activeModal === "shg" && (
      <RoleAuthModal
        role="shg"
        onClose={() => setActiveModal(null)}
        onSuccess={(email) => {
          setActiveModal(null);
          onSelectRole("shg", email);
        }}
        onGoogleAuth={() => handleGoogleAuth("shg")}
        googleLoading={authLoading}
      />
    )}

    {activeModal === "buyer" && (
      <RoleAuthModal
        role="buyer"
        onClose={() => setActiveModal(null)}
        onSuccess={(email) => {
          setActiveModal(null);
          onSelectRole("buyer", email);
        }}
        onGoogleAuth={() => handleGoogleAuth("buyer")}
        googleLoading={authLoading}
      />
    )}

    {activeModal === "admin" && (
      <div className="fixed inset-0 z-[100] bg-[#10201c]/60 backdrop-blur-md flex items-center justify-center p-4">

        <div className="w-full max-w-md bg-white rounded-[28px] shadow-2xl overflow-hidden">

          <div className="p-7 border-b border-slate-100">

            <div className="flex items-center justify-between">

              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-teal-700">
                  Secure access
                </div>

                <h2 className="text-2xl font-black mt-1">
                  Admin Portal
                </h2>
              </div>

              <button
                onClick={() => setActiveModal(null)}
                className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center"
              >
                ×
              </button>

            </div>

          </div>


          <form
            onSubmit={handleAdminSubmit}
            className="p-7 space-y-5"
          >

            <div>

              <label className="text-xs font-bold text-slate-600">
                Username
              </label>

              <div className="relative mt-2">

                <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />

                <input
                  value={adminUsername}
                  onChange={(e) => setAdminUsername(e.target.value)}
                  className="w-full h-12 rounded-xl border border-slate-200 pl-10 pr-4 bg-slate-50"
                  placeholder="Enter username"
                />

              </div>

            </div>


            <div>

              <label className="text-xs font-bold text-slate-600">
                Password
              </label>

              <div className="relative mt-2">

                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />

                <input
                  type="password"
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  className="w-full h-12 rounded-xl border border-slate-200 pl-10 pr-4 bg-slate-50"
                  placeholder="Enter password"
                />

              </div>

            </div>


            {adminError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-100 text-red-700 text-xs font-medium">
                {adminError}
              </div>
            )}


            <button
              type="submit"
              className="hs-btn hs-btn-primary w-full h-12"
            >
              <ShieldCheck className="w-4 h-4" />
              Enter Admin Portal
            </button>

          </form>

        </div>

      </div>
    )}

  </main>
  );
};
