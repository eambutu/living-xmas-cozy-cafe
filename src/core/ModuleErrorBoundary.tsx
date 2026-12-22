"use client";

import React from "react";

interface Props {
  moduleSlug: string;
  mode: "3d" | "ui";
  fallback?: React.ReactNode;
  children: React.ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ModuleErrorBoundary extends React.Component<Props, State> {
  state: State = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || "Unexpected module error",
    };
  }

  componentDidCatch(error: Error) {
    console.error(`[content:${this.props.moduleSlug}] crashed:`, error);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    if (this.props.fallback) return this.props.fallback;

    if (this.props.mode === "3d") {
      // Safe fallback mesh so a broken community module never white-screens the tavern.
      return (
        <mesh name="content-fallback" position={[0, 0.5, 0]}>
          <boxGeometry args={[0.8, 0.8, 0.8]} />
          <meshStandardMaterial color="#991b1b" wireframe />
        </mesh>
      );
    }

    return (
      <div data-content-fallback={this.props.moduleSlug} className="rounded-xl border border-amber-500/40 bg-stone-900/95 p-4 text-sm text-amber-100 shadow-lg">
        <p className="font-semibold">
          Module &ldquo;{this.props.moduleSlug}&rdquo; hit a snag
        </p>
        <p className="mt-1 text-xs text-stone-400">{this.state.message}</p>
      </div>
    );
  }
}
