package pl.skiperform.app;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SkiPowerPlugin.class);
        super.onCreate(savedInstanceState);
    }

    /** Optymalizacja baterii: czy aplikacja jest z niej zwolniona i systemowe okno z prośbą o zwolnienie. */
    @CapacitorPlugin(name = "SkiPower")
    public static class SkiPowerPlugin extends Plugin {
        @PluginMethod
        public void status(PluginCall call) {
            PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
            JSObject r = new JSObject();
            r.put("ignoring", pm != null && pm.isIgnoringBatteryOptimizations(getContext().getPackageName()));
            call.resolve(r);
        }

        @PluginMethod
        public void request(PluginCall call) {
            try {
                Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                i.setData(Uri.parse("package:" + getContext().getPackageName()));
                getActivity().startActivity(i);
                call.resolve();
            } catch (Exception e) {
                call.reject(String.valueOf(e.getMessage()));
            }
        }
    }
}
