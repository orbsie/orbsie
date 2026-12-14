import type { Metadata } from "next";
import { CatalogBrowser } from "@/components/catalog-browser";
import styles from "@/components/catalog-browser.module.css";

export const metadata: Metadata = {
  title: "Model catalog | Orbsie",
  description: "Explore and preview 3D models from the Orbsie catalog.",
};

export default function CatalogPage() {
  return (
    <main className={styles.page}>
      <header className={styles.pageHeader}>
        <h1>Model catalog</h1>
        <a href="/">Open Orbsie</a>
      </header>
      <CatalogBrowser />
    </main>
  );
}
