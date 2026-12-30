import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Tree-shake barrel imports from large libraries. This dramatically speeds up
  // dev compilation and shrinks the client bundle (lucide-react alone is imported
  // in ~30 files) by rewriting `import { X } from 'pkg'` to direct deep imports.
  experimental: {
    optimizePackageImports: [
      "lucide-react",
      "recharts",
      "date-fns",
      "framer-motion",
      "@dnd-kit/core",
      "@dnd-kit/sortable",
      "@dnd-kit/utilities",
    ],
  },
};

export default nextConfig;
