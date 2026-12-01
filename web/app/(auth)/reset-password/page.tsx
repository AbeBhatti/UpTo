import { Suspense } from "react";
import styles from "../auth.module.css";
import { ResetPasswordScreen } from "./ResetPasswordScreen";

export default function ResetPasswordPage() {
  return (
    <main className={styles.screen}>
      {/* useSearchParams needs a Suspense boundary to prerender. */}
      <Suspense>
        <ResetPasswordScreen />
      </Suspense>
    </main>
  );
}
