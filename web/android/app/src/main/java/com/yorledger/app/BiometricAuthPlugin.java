package com.yorledger.app;

import android.os.Handler;
import android.os.Looper;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.concurrent.Executor;

@CapacitorPlugin(name = "BiometricAuth")
public class BiometricAuthPlugin extends Plugin {
    private static final int AUTHENTICATORS =
        BiometricManager.Authenticators.BIOMETRIC_STRONG | BiometricManager.Authenticators.BIOMETRIC_WEAK;

    @PluginMethod
    public void isAvailable(PluginCall call) {
        BiometricManager bm = BiometricManager.from(getContext());
        int status = bm.canAuthenticate(AUTHENTICATORS);
        JSObject ret = new JSObject();
        boolean available = (status == BiometricManager.BIOMETRIC_SUCCESS);
        ret.put("available", available);
        if (status == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED) {
            ret.put("reason", "NONE_ENROLLED");
        } else if (status == BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE) {
            ret.put("reason", "NO_HARDWARE");
        } else if (status == BiometricManager.BIOMETRIC_ERROR_HW_UNAVAILABLE) {
            ret.put("reason", "HW_UNAVAILABLE");
        } else if (available) {
            ret.put("reason", "AVAILABLE");
        } else {
            ret.put("reason", "UNAVAILABLE");
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void authenticate(PluginCall call) {
        String title = call.getString("title", "Unlock YorLedger");
        String subtitle = call.getString("subtitle", "Verify your identity to access your shop");
        String negativeButton = call.getString("negativeButtonText", "Use PIN");

        BiometricManager bm = BiometricManager.from(getContext());
        if (bm.canAuthenticate(AUTHENTICATORS) != BiometricManager.BIOMETRIC_SUCCESS) {
            call.reject("Biometric authentication is not available on this device.", "UNAVAILABLE");
            return;
        }

        new Handler(Looper.getMainLooper()).post(() -> {
            Executor executor = ContextCompat.getMainExecutor(getContext());
            BiometricPrompt prompt = new BiometricPrompt(
                getActivity(),
                executor,
                new BiometricPrompt.AuthenticationCallback() {
                    @Override
                    public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                        JSObject ret = new JSObject();
                        ret.put("verified", true);
                        call.resolve(ret);
                    }

                    @Override
                    public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                        if (
                            errorCode == BiometricPrompt.ERROR_USER_CANCELED ||
                            errorCode == BiometricPrompt.ERROR_NEGATIVE_BUTTON ||
                            errorCode == BiometricPrompt.ERROR_CANCELED
                        ) {
                            call.reject(errString.toString(), "USER_CANCELLED");
                        } else if (
                            errorCode == BiometricPrompt.ERROR_LOCKOUT ||
                            errorCode == BiometricPrompt.ERROR_LOCKOUT_PERMANENT
                        ) {
                            call.reject(errString.toString(), "LOCKED_OUT");
                        } else {
                            call.reject(errString.toString(), "AUTH_ERROR");
                        }
                    }

                    @Override
                    public void onAuthenticationFailed() {
                        // System prompt remains visible for retry; no-op until error or success.
                    }
                }
            );

            BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                .setTitle(title)
                .setSubtitle(subtitle)
                .setNegativeButtonText(negativeButton)
                .setAllowedAuthenticators(AUTHENTICATORS)
                .build();

            prompt.authenticate(info);
        });
    }
}
