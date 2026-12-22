package com.yorledger.app;

import android.app.Activity;
import android.content.Intent;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.signin.GoogleSignIn;
import com.google.android.gms.auth.api.signin.GoogleSignInAccount;
import com.google.android.gms.auth.api.signin.GoogleSignInClient;
import com.google.android.gms.auth.api.signin.GoogleSignInOptions;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.CommonStatusCodes;
import com.google.android.gms.tasks.Task;

@CapacitorPlugin(name = "GoogleAuth")
public class GoogleAuthPlugin extends Plugin {

    private String resolveWebClientId(String overrideClientId) {
        if (overrideClientId != null && !overrideClientId.trim().isEmpty()) {
            return overrideClientId.trim();
        }
        int resId = getContext()
            .getResources()
            .getIdentifier("default_web_client_id", "string", getContext().getPackageName());
        if (resId != 0) {
            String val = getContext().getString(resId);
            if (val != null && !val.trim().isEmpty()) {
                return val.trim();
            }
        }
        return "";
    }

    @PluginMethod
    public void isConfigured(PluginCall call) {
        String webClientId = resolveWebClientId(call.getString("webClientId", ""));
        JSObject ret = new JSObject();
        ret.put("configured", !webClientId.isEmpty());
        call.resolve(ret);
    }

    @PluginMethod
    public void signIn(PluginCall call) {
        String webClientId = resolveWebClientId(call.getString("webClientId", ""));
        if (webClientId.isEmpty()) {
            call.reject(
                "Native Google Sign-In is not configured for this APK (missing google-services.json default_web_client_id or VITE_GOOGLE_WEB_CLIENT_ID).",
                "CONFIG_MISSING"
            );
            return;
        }

        GoogleSignInOptions gso = new GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
            .requestIdToken(webClientId)
            .requestEmail()
            .build();
        GoogleSignInClient client = GoogleSignIn.getClient(getActivity(), gso);
        // Sign out first so the account chooser always appears cleanly
        client.signOut().addOnCompleteListener(task -> {
            Intent signInIntent = client.getSignInIntent();
            startActivityForResult(call, signInIntent, "handleSignInResult");
        });
    }

    @ActivityCallback
    private void handleSignInResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() == Activity.RESULT_CANCELED) {
            call.reject("Google sign-in was cancelled.", "USER_CANCELLED");
            return;
        }
        Task<GoogleSignInAccount> task = GoogleSignIn.getSignedInAccountFromIntent(result.getData());
        try {
            GoogleSignInAccount account = task.getResult(ApiException.class);
            String idToken = account != null ? account.getIdToken() : null;
            if (idToken == null || idToken.isEmpty()) {
                call.reject("Google did not return an ID token. Verify SHA-1 fingerprint and OAuth Web Client ID.", "NO_ID_TOKEN");
                return;
            }
            JSObject ret = new JSObject();
            ret.put("idToken", idToken);
            ret.put("email", account.getEmail() != null ? account.getEmail() : "");
            call.resolve(ret);
        } catch (ApiException e) {
            if (e.getStatusCode() == CommonStatusCodes.CANCELED) {
                call.reject("Google sign-in was cancelled.", "USER_CANCELLED");
            } else {
                call.reject("Google sign-in failed (code " + e.getStatusCode() + ").", "SIGN_IN_FAILED");
            }
        }
    }
}
