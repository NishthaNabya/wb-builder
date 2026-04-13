import { useEffect, useRef, useState } from "react";
import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import { Crosshair, Wind, AlertTriangle, X, MapPin, Droplets } from "lucide-react";
import { enrichSubstations, enrichTransmissionLines } from "./data/enrichData";

type SoundingPoint = {
  altitude_ft: number;
  wind_speed_mph: number;
  wind_dir: string;
  humidity_pct: number;
  u_component: number;
  v_component: number;
  pressure_hpa: number;
};

const mphToMs = (mph: number) => (mph * 0.44704);

// --- WINDBORNE MOCK DATA ENGINE ---
function generateWindborneSounding(_lat: number, _lng: number): SoundingPoint[] {
  const profile: SoundingPoint[] = [];
  const altitudes = [0, 50, 150, 300, 500, 1000, 1500, 2000];
  const pressures = [1013, 1007, 998, 985, 968, 932, 898, 866];
  const dirs = ["NE", "NE", "ENE", "E", "E", "ESE", "ESE", "ESE"];
  const dirAngles = [45, 45, 67, 90, 90, 112, 112, 112];

  let baseSpeed = Math.floor(Math.random() * 5) + 10;
  let baseHum = 42 + Math.floor(Math.random() * 6);

  for (let i = 0; i < altitudes.length; i++) {
    const alt = altitudes[i];
    if (alt === 0) {
    } else if (alt <= 150) {
      baseSpeed += Math.floor(Math.random() * 15) + 15;
      baseHum -= Math.floor(Math.random() * 10) + 5;
    } else if (alt <= 500) {
      baseSpeed += Math.floor(Math.random() * 10) + 5;
      baseHum -= Math.floor(Math.random() * 8) + 4;
      baseHum = Math.max(10, baseHum);
    } else {
      baseSpeed += Math.floor(Math.random() * 5) - 2;
      baseHum = Math.max(8, baseHum - 2);
    }
    const rad = (dirAngles[i] * Math.PI) / 180;
    const ms = mphToMs(baseSpeed);
    profile.push({
      altitude_ft: alt,
      wind_speed_mph: baseSpeed,
      wind_dir: dirs[i],
      humidity_pct: baseHum,
      u_component: parseFloat((ms * Math.sin(rad)).toFixed(1)),
      v_component: parseFloat((-ms * Math.cos(rad)).toFixed(1)),
      pressure_hpa: pressures[i],
    });
  }
  return profile;
}

type Props = Record<string, any> | null;

// --- UNIFIED DUSTY PALETTE ---
const PALETTE = {
  CRITICAL: "#cc5a5a",
  ELEVATED: "#d4a154",
  LOW: "#6b9471",
  SAFE: "#6d889c",
  CANVAS: "#f8f9fa",
  PANEL_BG: "#ffffff",
  CARD_BG: "#f3f6f9",
  TEXT_PRIMARY: "#2d3748",
  TEXT_SECONDARY: "#718096",
  BORDER: "#e2e8f0",
};

const SUBSTATION_DEFAULT = {
  radius: 6, color: PALETTE.SAFE, opacity: 0.8,
  glowRadius: 18, glowColor: PALETTE.SAFE, glowOpacity: 0.25, glowBlur: 1.0,
  strokeColor: "#FFFFFF", strokeWidth: 2, strokeOpacity: 0.9,
};

export default function MapView() {
  const mapContainer = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);

  // CRITICAL FIX: Track when the map is actually loaded so React doesn't crash it
  const [mapLoaded, setMapLoaded] = useState(false);
  const [missingMapboxToken, setMissingMapboxToken] = useState(false);

  const [selectedProps, setSelectedProps] = useState<Props>(null);
  const [selectedCountyName, setSelectedCountyName] = useState<string | null>(null);

  const [showSubstations, setShowSubstations] = useState(true);
  const [riskView, setRiskView] = useState(false);
  const [showCounties, setShowCounties] = useState(true);
  const [isPanelCollapsed, setIsPanelCollapsed] = useState(false);
  const [showFireZones, setShowFireZones] = useState(false);
  const [probeMode, setProbeMode] = useState(false);
  const [probeResult, setProbeResult] = useState<{ lng: number, lat: number, profile: SoundingPoint[] } | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [riskFilter, setRiskFilter] = useState("All Risk");
  const [assetFilter, setAssetFilter] = useState("All Assets");
  const [regionFilter, setRegionFilter] = useState("All Regions");
  const [activeDropdown, setActiveDropdown] = useState<string | null>(null);

  useEffect(() => {
    if (!showSubstations && riskView) setRiskView(false);
  }, [showSubstations, riskView]);

  // MAPBOX INITIALIZATION
  useEffect(() => {
    const token = import.meta.env.VITE_MAPBOX_TOKEN as string | undefined;
    if (!token || token.trim().length === 0) {
      setMissingMapboxToken(true);
      return;
    }
    setMissingMapboxToken(false);
    mapboxgl.accessToken = token;

    if (!mapContainer.current || mapRef.current) return;

    const map = new mapboxgl.Map({
      container: mapContainer.current,
      style: "mapbox://styles/mapbox/light-v11",
      center: [-122.2, 37.7],
      zoom: 9,
    });

    map.addControl(new mapboxgl.NavigationControl(), "top-right");

    map.on("load", async () => {
      const [countiesRes, substationsRes, linesRes] = await Promise.all([
        fetch("/data/counties.geojson"),
        fetch("/data/substations.geojson"),
        fetch("/data/transmission_lines.geojson"),
      ]);

      if (countiesRes.ok && substationsRes.ok && linesRes.ok) {
        const counties = await countiesRes.json();
        const substations = enrichSubstations(await substationsRes.json());
        const lines = enrichTransmissionLines(await linesRes.json());

        // Base Canvas Mute
        if (map.getLayer("water")) map.setPaintProperty("water", "fill-color", "#cedae3");
        if (map.getLayer("background")) map.setPaintProperty("background", "background-color", PALETTE.CANVAS);
        if (map.getLayer("land")) map.setPaintProperty("land", "background-color", PALETTE.CANVAS);

        ["road-label", "settlement-label", "poi-label", "natural-label"].forEach(layer => {
          if (map.getLayer(layer)) map.setLayoutProperty(layer, "visibility", "none");
        });

        // Layer Additions
        map.addSource("counties", { type: "geojson", data: counties });
        map.addLayer({ id: "counties-fill", type: "fill", source: "counties", paint: { "fill-color": "#ffffff", "fill-opacity": 0.1 } });
        map.addLayer({ id: "counties-outline", type: "line", source: "counties", paint: { "line-color": "#cbd5e1", "line-width": 1.0, "line-opacity": 0.5 } });

        map.addSource("transmission-lines", { type: "geojson", data: lines });
        map.addLayer({ id: "transmission-lines", type: "line", source: "transmission-lines", paint: { "line-color": PALETTE.TEXT_SECONDARY, "line-width": 1.0, "line-opacity": 0.4 } });

        map.addSource("substations", { type: "geojson", data: substations });
        map.addLayer({
          id: "substations-glow", type: "circle", source: "substations",
          paint: {
            "circle-radius": SUBSTATION_DEFAULT.glowRadius,
            "circle-color": SUBSTATION_DEFAULT.glowColor,
            "circle-blur": SUBSTATION_DEFAULT.glowBlur,
            "circle-opacity": SUBSTATION_DEFAULT.glowOpacity
          }
        });
        map.addLayer({
          id: "substations-points", type: "circle", source: "substations",
          paint: {
            "circle-radius": SUBSTATION_DEFAULT.radius,
            "circle-color": SUBSTATION_DEFAULT.color,
            "circle-stroke-color": "#ffffff",
            "circle-stroke-width": SUBSTATION_DEFAULT.strokeWidth,
            "circle-opacity": 0.9
          }
        });

        const fireZoneData = {
          type: "FeatureCollection",
          features: [{ type: "Feature", properties: { zone_id: "FW-992", model: "WeatherMesh-5c", confidence: 94, threat: "Diablo Wind Intrusion", peak_gusts: 68 }, geometry: { type: "Polygon", coordinates: [[[-122.1, 37.8], [-122.0, 37.8], [-122.0, 37.7], [-122.1, 37.7], [-122.1, 37.8]]] } }]
        };
        map.addSource("fire-weather", { type: "geojson", data: fireZoneData as any });
        map.addLayer({ id: "fire-weather-fill", type: "fill", source: "fire-weather", paint: { "fill-color": PALETTE.CRITICAL, "fill-opacity": 0.12 } });
        map.addLayer({ id: "fire-weather-outline", type: "line", source: "fire-weather", paint: { "line-color": PALETTE.CRITICAL, "line-width": 2, "line-opacity": 0.8 } });

        map.on("click", "substations-points", (e) => {
          if (probeMode) return;
          const props = e.features?.[0]?.properties;
          setSelectedProps((props as any) ?? null);
          setSelectedCountyName(null);
        });
        map.on("mouseenter", "substations-points", () => map.getCanvas().style.cursor = "pointer");
        map.on("mouseleave", "substations-points", () => map.getCanvas().style.cursor = "");

        // Set loaded to true so React can start managing the state safely
        setMapLoaded(true);
      }
    });

    mapRef.current = map;
  }, []);

  // MASTER LAYER SYNC (Combines all visibilities and filters cleanly)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;

    // 1. Visibilities
    const visCounties = showCounties ? "visible" : "none";
    if (map.getLayer("counties-fill")) map.setLayoutProperty("counties-fill", "visibility", visCounties);
    if (map.getLayer("counties-outline")) map.setLayoutProperty("counties-outline", "visibility", visCounties);

    const visSubs = showSubstations ? "visible" : "none";
    if (map.getLayer("substations-points")) map.setLayoutProperty("substations-points", "visibility", visSubs);
    if (map.getLayer("substations-glow")) map.setLayoutProperty("substations-glow", "visibility", visSubs);

    const visFire = showFireZones ? "visible" : "none";
    if (map.getLayer("fire-weather-fill")) map.setLayoutProperty("fire-weather-fill", "visibility", visFire);
    if (map.getLayer("fire-weather-outline")) map.setLayoutProperty("fire-weather-outline", "visibility", visFire);

    // 2. Risk View Styling
    if (riskView) {
      map.setPaintProperty("substations-points", "circle-radius", ["step", ["get", "criticality_score"], 4, 26, 5, 51, 7, 76, 10]);
      map.setPaintProperty("substations-points", "circle-color", ["step", ["get", "criticality_score"], PALETTE.SAFE, 26, PALETTE.LOW, 51, PALETTE.ELEVATED, 76, PALETTE.CRITICAL]);
      map.setPaintProperty("substations-glow", "circle-color", ["step", ["get", "criticality_score"], PALETTE.SAFE, 26, PALETTE.LOW, 51, PALETTE.ELEVATED, 76, PALETTE.CRITICAL]);
      map.setPaintProperty("substations-glow", "circle-radius", ["step", ["get", "criticality_score"], 8, 26, 12, 51, 18, 76, 24]);
      map.setPaintProperty("substations-glow", "circle-opacity", 0.15);
    } else {
      map.setPaintProperty("substations-points", "circle-radius", SUBSTATION_DEFAULT.radius);
      map.setPaintProperty("substations-points", "circle-color", SUBSTATION_DEFAULT.color);
      map.setPaintProperty("substations-glow", "circle-color", SUBSTATION_DEFAULT.glowColor);
      map.setPaintProperty("substations-glow", "circle-radius", SUBSTATION_DEFAULT.glowRadius);
      map.setPaintProperty("substations-glow", "circle-opacity", SUBSTATION_DEFAULT.glowOpacity);
    }

    // 3. Search & Filters
    const subFilter: any[] = ["all"];
    if (searchQuery.trim() !== "") {
      const q = searchQuery.toLowerCase();
      subFilter.push(["any", ["in", q, ["downcase", ["get", "name"]]], ["in", q, ["downcase", ["get", "asset_id"]]]]);
    }
    if (riskFilter !== "All Risk") {
      if (riskFilter === "Critical") subFilter.push([">", ["get", "criticality_score"], 75]);
      if (riskFilter === "Elevated") subFilter.push(["all", [">", ["get", "criticality_score"], 50], ["<=", ["get", "criticality_score"], 75]]);
      if (riskFilter === "Low") subFilter.push(["all", [">", ["get", "criticality_score"], 25], ["<=", ["get", "criticality_score"], 50]]);
      if (riskFilter === "Safe") subFilter.push(["<=", ["get", "criticality_score"], 25]);
    }
    if (regionFilter !== "All Regions") {
      subFilter.push(["==", ["get", "operator_zone"], regionFilter]);
    }

    if (map.getLayer("substations-points")) {
      map.setFilter("substations-points", subFilter.length > 1 ? subFilter : null);
      map.setFilter("substations-glow", subFilter.length > 1 ? subFilter : null);
      map.setLayoutProperty("substations-points", "visibility", (assetFilter === "All Assets" || assetFilter === "Substations") ? "visible" : "none");
      map.setLayoutProperty("substations-glow", "visibility", (assetFilter === "All Assets" || assetFilter === "Substations") ? "visible" : "none");
    }

    if (map.getLayer("transmission-lines")) {
      map.setLayoutProperty("transmission-lines", "visibility", (assetFilter === "All Assets" || assetFilter === "Lines") ? "visible" : "none");
    }

  }, [showCounties, showSubstations, showFireZones, riskView, mapLoaded, searchQuery, riskFilter, assetFilter, regionFilter]);

  // PHASE 4: VERTICAL SOUNDING PROBE LOGIC
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;

    const handleProbeClick = (e: any) => {
      if (!probeMode) return;
      const lng = e.lngLat.lng;
      const lat = e.lngLat.lat;
      const profile = generateWindborneSounding(lat, lng);
      setProbeResult({ lng, lat, profile });
    };

    if (probeMode) {
      map.getCanvas().style.cursor = "crosshair";
      map.on("click", handleProbeClick);
    } else {
      map.getCanvas().style.cursor = "";
      setProbeResult(null);
    }

    return () => {
      if (map) map.off("click", handleProbeClick);
    };
  }, [probeMode, mapLoaded]);

  if (missingMapboxToken) {
    return (
      <div style={{ display: "flex", width: "100vw", height: "100vh", justifyContent: "center", alignItems: "center", padding: 24, background: "#fafafa" }}>
        Missing Mapbox Token
      </div>
    );
  }

  return (
    <div style={{ width: "100vw", height: "100vh", position: "relative", overflow: "hidden", margin: 0, padding: 0, fontFamily: "Inter, ui-sans-serif, system-ui, -apple-system, sans-serif" }}>
      <style>{`
        .psps-panel::-webkit-scrollbar { display: none; }
        @keyframes pulse-live { 0%, 100% { opacity: 1; } 50% { opacity: 0.4; } }
      `}</style>

      {/* FULL BLEED MAP */}
      <div ref={mapContainer} style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />

      {/* FULL-WIDTH COMMAND HEADER */}
      <div style={{
        position: "absolute", top: 0, left: 0, right: 0, height: 56, zIndex: 50,
        background: "#0f172a", padding: "0 24px", display: "flex", justifyContent: "space-between", alignItems: "center",
        fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace"
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z" /></svg>
          <span style={{ fontSize: 13, fontWeight: 700, color: "#f8fafc", letterSpacing: "0.06em" }}>CALIFORNIA POWER</span>
          <span style={{ fontSize: 13, color: "#475569" }}>|</span>
          <span style={{ fontSize: 12, fontWeight: 600, color: "#94a3b8", letterSpacing: "0.04em" }}>PSPS COMMAND</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <MapPin size={13} color="#64748b" />
          <span style={{ fontSize: 11, color: "#64748b", letterSpacing: "0.06em" }}>SECTOR LOCK:</span>
          <span style={{ fontSize: 11, color: "#e2e8f0", fontWeight: 600, letterSpacing: "0.04em" }}>BAY AREA</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ fontSize: 11, color: "#64748b", letterSpacing: "0.06em" }}>SYSTEM STATUS:</span>
          <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
            <div style={{ width: 7, height: 7, borderRadius: "50%", background: "#22c55e", animation: "pulse-live 2s ease-in-out infinite" }} />
            <span style={{ fontSize: 11, fontWeight: 700, color: "#22c55e", letterSpacing: "0.04em" }}>NOMINAL</span>
          </div>
        </div>
      </div>

      {/* SEARCH & FILTER BAR */}
      <div style={{
        position: "absolute", top: 76, left: 24, zIndex: 10, background: "rgba(255,255,255,0.92)", backdropFilter: "blur(12px)",
        borderRadius: 12, border: "1px solid rgba(0,0,0,0.06)", boxShadow: "0 2px 12px rgba(0,0,0,0.06)", padding: "7px 12px",
        display: "flex", alignItems: "center", gap: 8
      }}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>
        <input placeholder="Search assets..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} style={{ border: "none", outline: "none", fontSize: 12, color: "#334155", width: 120, background: "transparent" }} />
        <div style={{ width: 1, height: 18, background: "#e2e8f0" }} />
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" /></svg>
        <div style={{ width: 1, height: 18, background: "#e2e8f0" }} />

        {/* Risk Filter */}
        <div style={{ position: "relative" }}>
          <div onClick={() => setActiveDropdown(activeDropdown === "risk" ? null : "risk")} style={{ fontSize: 11, fontWeight: 500, color: riskFilter !== "All Risk" ? "#1e293b" : "#64748b", padding: "4px 10px", borderRadius: 6, border: "1px solid #e2e8f0", background: riskFilter !== "All Risk" ? "#f1f5f9" : "rgba(255,255,255,0.6)", cursor: "pointer", display: "flex", alignItems: "center", gap: 4 }}>
            {riskFilter} <span style={{ fontSize: 8, color: "#94a3b8" }}>▼</span>
          </div>
          {activeDropdown === "risk" && (
            <div style={{ position: "absolute", top: "calc(100% + 6px)", left: 0, background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: 8, boxShadow: "0 4px 12px rgba(0,0,0,0.1)", zIndex: 100, minWidth: 120, overflow: "hidden" }}>
              {["All Risk", "Safe", "Low", "Elevated", "Critical"].map(opt => (
                <div key={opt} onClick={() => { setRiskFilter(opt); setActiveDropdown(null); }} style={{ padding: "8px 12px", fontSize: 11, color: riskFilter === opt ? "#2563eb" : "#475569", cursor: "pointer", background: riskFilter === opt ? "#f8fafc" : "transparent" }}>{opt}</div>
              ))}
            </div>
          )}
        </div>

        {/* Asset Filter */}
        <div style={{ position: "relative" }}>
          <div onClick={() => setActiveDropdown(activeDropdown === "asset" ? null : "asset")} style={{ fontSize: 11, fontWeight: 500, color: assetFilter !== "All Assets" ? "#1e293b" : "#64748b", padding: "4px 10px", borderRadius: 6, border: "1px solid #e2e8f0", background: assetFilter !== "All Assets" ? "#f1f5f9" : "rgba(255,255,255,0.6)", cursor: "pointer", display: "flex", alignItems: "center", gap: 4 }}>
            {assetFilter} <span style={{ fontSize: 8, color: "#94a3b8" }}>▼</span>
          </div>
          {activeDropdown === "asset" && (
            <div style={{ position: "absolute", top: "calc(100% + 6px)", left: 0, background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: 8, boxShadow: "0 4px 12px rgba(0,0,0,0.1)", zIndex: 100, minWidth: 120, overflow: "hidden" }}>
              {["All Assets", "Substations", "Lines"].map(opt => (
                <div key={opt} onClick={() => { setAssetFilter(opt); setActiveDropdown(null); }} style={{ padding: "8px 12px", fontSize: 11, color: assetFilter === opt ? "#2563eb" : "#475569", cursor: "pointer", background: assetFilter === opt ? "#f8fafc" : "transparent" }}>{opt}</div>
              ))}
            </div>
          )}
        </div>

        {/* Region Filter */}
        <div style={{ position: "relative" }}>
          <div onClick={() => setActiveDropdown(activeDropdown === "region" ? null : "region")} style={{ fontSize: 11, fontWeight: 500, color: regionFilter !== "All Regions" ? "#1e293b" : "#64748b", padding: "4px 10px", borderRadius: 6, border: "1px solid #e2e8f0", background: regionFilter !== "All Regions" ? "#f1f5f9" : "rgba(255,255,255,0.6)", cursor: "pointer", display: "flex", alignItems: "center", gap: 4 }}>
            {regionFilter} <span style={{ fontSize: 8, color: "#94a3b8" }}>▼</span>
          </div>
          {activeDropdown === "region" && (
            <div style={{ position: "absolute", top: "calc(100% + 6px)", left: 0, background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: 8, boxShadow: "0 4px 12px rgba(0,0,0,0.1)", zIndex: 100, minWidth: 140, overflow: "hidden" }}>
              {["All Regions", "SF Peninsula", "North Bay", "South Bay", "East Bay"].map(opt => (
                <div key={opt} onClick={() => { setRegionFilter(opt); setActiveDropdown(null); }} style={{ padding: "8px 12px", fontSize: 11, color: regionFilter === opt ? "#2563eb" : "#475569", cursor: "pointer", background: regionFilter === opt ? "#f8fafc" : "transparent" }}>{opt}</div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* MAP TOOLS */}
      <div style={{
        position: "absolute", top: 76, left: "50%", transform: "translateX(-50%)", zIndex: 10,
        background: "rgba(255,255,255,0.92)", backdropFilter: "blur(12px)", borderRadius: 999, boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
        padding: "4px 5px", border: "1px solid rgba(0,0,0,0.06)", display: "flex", alignItems: "center", gap: 1,
      }}>
        {[
          <svg key="m" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 9l-3 3 3 3" /><path d="M9 5l3-3 3 3" /><path d="M15 19l-3 3-3-3" /><path d="M19 9l3 3-3 3" /><line x1="2" y1="12" x2="22" y2="12" /><line x1="12" y1="2" x2="12" y2="22" /></svg>,
          <svg key="z" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /><line x1="11" y1="8" x2="11" y2="14" /><line x1="8" y1="11" x2="14" y2="11" /></svg>,
        ].map((icon, i) => (
          <button key={i} style={{ width: 30, height: 30, borderRadius: 999, border: "none", background: "transparent", color: "#64748b", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>{icon}</button>
        ))}
      </div>

      {/* BOTTOM METRICS BAR */}
      <div style={{
        position: "absolute", bottom: 0, left: 0, right: 0, height: 48, zIndex: 50,
        background: "#ffffff", borderTop: "1px solid #e2e8f0", padding: "0 24px", display: "flex", justifyContent: "space-between", alignItems: "center",
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: "#64748b", letterSpacing: "0.06em", textTransform: "uppercase" }}>RISK</div>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            {[{ c: PALETTE.SAFE, l: "Safe" }, { c: PALETTE.LOW, l: "Low" }, { c: PALETTE.ELEVATED, l: "Elevated" }, { c: PALETTE.CRITICAL, l: "Critical" }].map(i => (
              <div key={i.l} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <div style={{ width: 8, height: 8, borderRadius: "50%", background: i.c }} />
                <span style={{ fontSize: 12, color: PALETTE.TEXT_PRIMARY, fontWeight: 500 }}>{i.l}</span>
              </div>
            ))}
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", height: "100%" }}>
          <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", padding: "0 20px", borderLeft: `1px solid ${PALETTE.BORDER}` }}>
            <div style={{ fontSize: 15, fontWeight: 800, color: PALETTE.SAFE, lineHeight: 1 }}>98.7%</div>
            <div style={{ fontSize: 9, fontWeight: 700, color: PALETTE.TEXT_SECONDARY, letterSpacing: "0.05em", textTransform: "uppercase", marginTop: 3 }}>UPTIME</div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", padding: "0 20px", borderLeft: `1px solid ${PALETTE.BORDER}` }}>
            <div style={{ fontSize: 15, fontWeight: 800, color: PALETTE.CRITICAL, lineHeight: 1 }}>12</div>
            <div style={{ fontSize: 9, fontWeight: 700, color: PALETTE.TEXT_SECONDARY, letterSpacing: "0.05em", textTransform: "uppercase", marginTop: 3 }}>CRITICAL</div>
          </div>
        </div>
      </div>

      {/* SINGLE UNIFIED RIGHT PANEL */}
      {!isPanelCollapsed && (
        <div className="psps-panel" style={{
          position: "absolute", right: 24, top: 76, bottom: 68, width: 420,
          background: PALETTE.PANEL_BG, border: `1px solid ${PALETTE.BORDER}`, borderRadius: 16,
          boxShadow: "0 8px 40px rgba(0,0,0,0.08)", zIndex: 20,
          display: "flex", flexDirection: "column", overflow: "auto",
          msOverflowStyle: "none" as any, scrollbarWidth: "none" as any,
        }}>
          {/* MAP LAYERS SECTION */}
          <div style={{ padding: "16px 20px 14px", borderBottom: `1px solid ${PALETTE.BORDER}` }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: PALETTE.TEXT_SECONDARY }}>Map Layers</div>
              <button onClick={() => setIsPanelCollapsed(true)} style={{ background: "transparent", border: "none", cursor: "pointer", fontSize: 14, color: PALETTE.TEXT_SECONDARY }}>✕</button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <PanelToggle checked={showCounties} onChange={setShowCounties} label="Geographic Boundaries" accent={PALETTE.TEXT_PRIMARY} />
              <PanelToggle checked={showSubstations} onChange={setShowSubstations} label="Utility Assets" accent={PALETTE.TEXT_PRIMARY} />
              <PanelToggle checked={riskView} onChange={setRiskView} label="Criticality Telemetry" accent={PALETTE.CRITICAL} />
              <PanelToggle checked={showFireZones} onChange={setShowFireZones} label="Atmospheric Fire Zones" accent={PALETTE.TEXT_PRIMARY} />
              <button
                onClick={() => setProbeMode(!probeMode)}
                style={{
                  display: "flex", alignItems: "center", justifyContent: "center", gap: 10, marginTop: 16, padding: "12px", width: "100%", borderRadius: 8,
                  cursor: "pointer", transition: "all 0.15s ease",
                  background: probeMode ? "#1e293b" : "#ffffff", border: probeMode ? "none" : "1px solid #e2e8f0", color: probeMode ? "#ffffff" : "#64748b",
                }}
              >
                {probeMode ? (
                  <div style={{ position: "relative", display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <Crosshair size={18} color="#ffffff" />
                    <div style={{ position: "absolute", top: -2, right: -2, width: 8, height: 8, borderRadius: "50%", background: "#22c55e" }} />
                  </div>
                ) : <Crosshair size={18} />}
                <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase" }}>Arm Vertical Sounding Probe</span>
              </button>
            </div>
          </div>

          {/* SELECTED ASSET SECTION */}
          <div style={{ padding: "14px 20px", flex: 1 }}>
            {!selectedProps ? (
              <>
                <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "#6B7280", marginBottom: 10 }}>Selected Asset</div>
                <div style={{ padding: "24px 0", color: "#9CA3AF", fontSize: 12, textAlign: "center", border: "1px dashed #E5E7EB", borderRadius: 10 }}>Click a substation on the map</div>
              </>
            ) : (() => {
              let facilities = { hospitals: 0, schools: 0, water_treatment: 0, fire_stations: 0 };
              try { if (selectedProps?.critical_facilities) { facilities = typeof selectedProps.critical_facilities === "string" ? JSON.parse(selectedProps.critical_facilities) : selectedProps.critical_facilities; } } catch (e) { console.error("Parse fail", e); }

              const loadPct = selectedProps.current_load_pct ?? 0;
              const riskScore = selectedProps.criticality_score ?? 0;
              const riskColor = riskScore > 75 ? PALETTE.CRITICAL : riskScore > 50 ? PALETTE.ELEVATED : riskScore > 25 ? PALETTE.LOW : PALETTE.SAFE;
              const riskLabel = riskScore > 75 ? "CRITICAL RISK" : riskScore > 50 ? "ELEVATED" : riskScore > 25 ? "LOW RISK" : "SAFE";
              const ringR = 40; const ringC = 2 * Math.PI * ringR; const ringOffset = ringC - (riskScore / 100) * ringC;
              const totalSegs = 10; const filledSegs = Math.round((loadPct / 100) * totalSegs);

              return (
                <>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                    <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: PALETTE.TEXT_SECONDARY }}>Selected Asset</div>
                    <div style={{ fontSize: 10, fontWeight: 700, padding: "3px 8px", borderRadius: 4, background: riskColor, color: "#fff", border: "none" }}>{riskLabel}</div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 16 }}>
                    <div style={{ width: 36, height: 36, borderRadius: 10, background: PALETTE.CARD_BG, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={PALETTE.TEXT_PRIMARY} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z" /></svg>
                    </div>
                    <div>
                      <div style={{ fontSize: 16, fontWeight: 700, color: PALETTE.TEXT_PRIMARY }}>{selectedProps.name ?? "Unknown"}</div>
                      <div style={{ fontSize: 11, color: PALETTE.TEXT_SECONDARY, fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace" }}>ID: {selectedProps.asset_id ?? "—"}</div>
                    </div>
                  </div>

                  <div style={{ display: "flex", alignItems: "flex-start", gap: 16, marginBottom: 14 }}>
                    <div style={{ position: "relative", width: 100, height: 100, flexShrink: 0 }}>
                      <svg width="100" height="100" viewBox="0 0 100 100">
                        <circle cx="50" cy="50" r={ringR} fill="none" stroke={PALETTE.CARD_BG} strokeWidth="8" />
                        <circle cx="50" cy="50" r={ringR} fill="none" stroke={riskColor} strokeWidth="8" strokeDasharray={ringC} strokeDashoffset={ringOffset} strokeLinecap="round" transform="rotate(-90 50 50)" style={{ transition: "stroke-dashoffset 0.5s ease" }} />
                      </svg>
                      <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
                        <div style={{ fontSize: 26, fontWeight: 800, color: riskColor, lineHeight: 1, fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace" }}>{riskScore}</div>
                        <div style={{ fontSize: 8, fontWeight: 700, letterSpacing: "0.1em", color: PALETTE.TEXT_SECONDARY, textTransform: "uppercase", marginTop: 2 }}>RISK</div>
                      </div>
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 6 }}>
                        <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: "0.06em", color: PALETTE.TEXT_SECONDARY, textTransform: "uppercase" }}>Grid Load</span>
                        <span style={{ fontSize: 14, fontWeight: 700, color: loadPct > 80 ? PALETTE.CRITICAL : loadPct > 50 ? PALETTE.ELEVATED : PALETTE.TEXT_PRIMARY, fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace" }}>{loadPct}%</span>
                      </div>
                      <div style={{ display: "flex", gap: 3, marginBottom: 12 }}>
                        {Array.from({ length: totalSegs }).map((_, i) => (
                          <div key={i} style={{ flex: 1, height: 8, borderRadius: 2, background: i < filledSegs ? (i < totalSegs * 0.6 ? PALETTE.LOW : i < totalSegs * 0.8 ? PALETTE.ELEVATED : PALETTE.CRITICAL) : PALETTE.CARD_BG, transition: "background 0.3s ease" }} />
                        ))}
                      </div>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                        <div style={{ background: "#fff", border: `1px solid ${PALETTE.BORDER}`, borderRadius: 8, padding: "6px 8px", textAlign: "center" }}>
                          <div style={{ fontSize: 9, fontWeight: 600, color: PALETTE.TEXT_SECONDARY, textTransform: "uppercase", marginBottom: 2 }}>Customers</div>
                          <div style={{ fontSize: 14, fontWeight: 700, color: PALETTE.TEXT_PRIMARY, fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace" }}>{Number(selectedProps.customers_served ?? 0).toLocaleString()}</div>
                        </div>
                        <div style={{ background: "#fff", border: `1px solid ${PALETTE.BORDER}`, borderRadius: 8, padding: "6px 8px", textAlign: "center" }}>
                          <div style={{ fontSize: 9, fontWeight: 600, color: PALETTE.TEXT_SECONDARY, textTransform: "uppercase", marginBottom: 2 }}>Medical</div>
                          <div style={{ fontSize: 14, fontWeight: 700, color: facilities.hospitals > 0 ? PALETTE.CRITICAL : PALETTE.TEXT_PRIMARY, fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace" }}>{facilities.hospitals}</div>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6, marginBottom: 14 }}>
                    <TagPill icon={<AlertTriangle size={10} color={PALETTE.LOW} />} label="Vegetation" value={String(selectedProps.vegetation_proximity ?? "—")} bg={PALETTE.CARD_BG} border={PALETTE.BORDER} labelColor={PALETTE.LOW} valueColor={PALETTE.LOW} />
                    <TagPill icon={<MapPin size={10} color={PALETTE.TEXT_SECONDARY} />} label="Age" value={`${selectedProps.infrastructure_age_years ?? "—"} Yrs`} bg={PALETTE.CARD_BG} border={PALETTE.BORDER} labelColor={PALETTE.TEXT_SECONDARY} valueColor={PALETTE.TEXT_PRIMARY} />
                    <TagPill icon={<AlertTriangle size={10} color={PALETTE.CRITICAL} />} label="PSPS" value={String(selectedProps.psps_history_count ?? 0)} bg={PALETTE.CARD_BG} border={PALETTE.BORDER} labelColor={PALETTE.CRITICAL} valueColor={PALETTE.CRITICAL} />
                  </div>

                  <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "#6B7280", marginBottom: 10, display: "flex", alignItems: "center", gap: 6 }}>
                    <AlertTriangle size={14} color="#6B7280" /> Recommended Actions
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 14 }}>
                    <ActionRow icon={<AlertTriangle size={16} color={PALETTE.CRITICAL} />} iconBg={PALETTE.CARD_BG} title="Initiate PSPS Protocol" sub="Wind speeds forecasted to exceed safety thresholds in 4 hours" ctaLabel="Execute" ctaBg={PALETTE.CRITICAL} ctaColor="#fff" />
                    <ActionRow icon={<MapPin size={16} color={PALETTE.ELEVATED} />} iconBg={PALETTE.CARD_BG} title="Notify Critical Customers" sub={`${facilities.hospitals} medical facilities require 48-hour advance notice`} ctaLabel="Notify" />
                  </div>
                  <button style={{ width: "100%", padding: "12px", border: "none", borderRadius: 12, cursor: "pointer", background: PALETTE.CRITICAL, color: "#fff", fontSize: 13, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z" /></svg>
                    Simulate De-energization
                  </button>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* VERTICAL PROBE RESULT CARD */}
      {probeResult && (() => {
        const surface = probeResult.profile[0];
        const tLine = probeResult.profile.find(p => p.altitude_ft === 150)!;
        const surfMs = mphToMs(surface.wind_speed_mph);
        const tLineMs = mphToMs(tLine.wind_speed_mph);
        return (
          <div style={{
            position: "absolute", bottom: 64, left: "50%", transform: "translateX(-50%)",
            background: PALETTE.PANEL_BG, borderRadius: "8px", boxShadow: "0 20px 40px -8px rgba(0,0,0,0.25)", border: `1px solid ${PALETTE.BORDER}`,
            zIndex: 100, width: "360px", fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace", overflow: "hidden"
          }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", background: PALETTE.TEXT_PRIMARY, padding: "8px 14px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <Wind size={14} color={PALETTE.SAFE} />
                <div style={{ fontSize: 11, fontWeight: 700, color: "#e2e8f0", letterSpacing: "0.08em" }}>VERTICAL SOUNDING PROBE</div>
              </div>
              <button onClick={(e) => { e.stopPropagation(); setProbeResult(null); }} style={{ border: "none", background: "none", cursor: "pointer", color: "#64748b", display: "flex" }}><X size={16} /></button>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "6px 14px", background: "#1e293b", fontSize: 10, color: "#94a3b8" }}>
              <span>Model: <span style={{ color: "#38bdf8", fontWeight: 700 }}>WeatherMesh-5c (WM-5c)</span></span>
              <span>RMSE: <span style={{ color: "#34d399" }}>0.18</span> | Conf: <span style={{ color: "#34d399" }}>94.2%</span></span>
            </div>
            <div style={{ padding: "14px" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6, fontSize: 10, color: PALETTE.TEXT_SECONDARY, marginBottom: 14, background: PALETTE.CARD_BG, padding: "7px", borderRadius: 6, border: `1px solid ${PALETTE.BORDER}` }}>
                <MapPin size={11} color={PALETTE.TEXT_SECONDARY} />
                <span>LAT {probeResult.lat.toFixed(6)}</span><span style={{ color: PALETTE.BORDER }}>•</span><span>LNG {probeResult.lng.toFixed(6)}</span>
              </div>
              <div style={{ display: "flex", gap: 14, marginBottom: 14 }}>
                <div style={{ flex: 1, background: PALETTE.CARD_BG, borderRadius: 6, padding: "8px", border: `1px solid ${PALETTE.BORDER}` }}>
                  <div style={{ fontSize: 9, fontWeight: 700, color: PALETTE.TEXT_SECONDARY, textTransform: "uppercase", display: "flex", alignItems: "center", gap: 4, marginBottom: 6 }}><Wind size={10} /> WIND SPEED vs ALT</div>
                  <div style={{ position: "relative", width: "100%", height: 110 }}>
                    <svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
                      <rect x="0" y="0" width="100" height="100" fill="#ffffff" rx="3" />
                      <rect x="0" y="80" width="100" height="10" fill={PALETTE.CRITICAL} opacity="0.1" />
                      <text x="2" y="87" fontSize="4.5" fill={PALETTE.CRITICAL} fontWeight="700" fontFamily="monospace">T-LINE 100-200ft</text>
                      {[25, 50, 75].map((y, i) => <line key={i} x1="0" y1={y} x2="100" y2={y} stroke={PALETTE.BORDER} strokeWidth="0.5" />)}
                      <polyline fill="none" stroke={PALETTE.TEXT_PRIMARY} strokeWidth="1.5" points={probeResult.profile.map(p => `${Math.min((p.wind_speed_mph / 80) * 100, 100)},${100 - (Math.min(p.altitude_ft, 1000) / 1000) * 100}`).join(" ")} />
                      {probeResult.profile.map((p, i) => {
                        const isCrit = p.altitude_ft === 150;
                        return <circle key={i} cx={Math.min((p.wind_speed_mph / 80) * 100, 100)} cy={100 - (Math.min(p.altitude_ft, 1000) / 1000) * 100} r={isCrit ? "3.5" : "1.8"} fill={isCrit ? PALETTE.CRITICAL : PALETTE.TEXT_SECONDARY} stroke={isCrit ? "#fff" : "none"} strokeWidth="1" />;
                      })}
                    </svg>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", marginTop: 3, fontSize: 8, color: PALETTE.TEXT_SECONDARY }}><span>0 m/s</span><span>35 m/s</span></div>
                </div>
                <div style={{ width: 115, display: "flex", flexDirection: "column", gap: 5 }}>
                  <div style={{ background: PALETTE.CARD_BG, borderRadius: 6, padding: "8px", border: `1px solid ${PALETTE.BORDER}` }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 3, marginBottom: 5 }}><Droplets size={10} color="#0ea5e9" /><span style={{ fontSize: 8, fontWeight: 700, color: PALETTE.TEXT_SECONDARY, textTransform: "uppercase" }}>Humidity</span></div>
                    <div style={{ fontSize: 9, color: PALETTE.TEXT_PRIMARY, display: "flex", justifyContent: "space-between", marginBottom: 2 }}><span>SFC</span><span style={{ fontWeight: 700 }}>{surface.humidity_pct}%</span></div>
                    <div style={{ fontSize: 9, color: PALETTE.CRITICAL, display: "flex", justifyContent: "space-between", fontWeight: 700 }}><span>150ft</span><span>{tLine.humidity_pct}%</span></div>
                  </div>
                  <div style={{ background: PALETTE.CARD_BG, borderRadius: 6, padding: "8px", border: `1px solid ${PALETTE.BORDER}` }}>
                    <div style={{ fontSize: 8, fontWeight: 700, color: PALETTE.TEXT_SECONDARY, textTransform: "uppercase", marginBottom: 5 }}>Pressure</div>
                    <div style={{ fontSize: 9, color: PALETTE.TEXT_PRIMARY, display: "flex", justifyContent: "space-between", marginBottom: 2 }}><span>SFC</span><span style={{ fontWeight: 700 }}>{surface.pressure_hpa} hPa</span></div>
                    <div style={{ fontSize: 9, color: PALETTE.TEXT_PRIMARY, display: "flex", justifyContent: "space-between" }}><span>150ft</span><span style={{ fontWeight: 700 }}>{tLine.pressure_hpa} hPa</span></div>
                  </div>
                  <div style={{ background: "#fef2f2", borderRadius: 6, padding: "8px", border: `1px solid ${PALETTE.BORDER}`, flex: 1, display: "flex", flexDirection: "column", justifyContent: "center" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 3, marginBottom: 3 }}><AlertTriangle size={10} color={PALETTE.CRITICAL} /><span style={{ fontSize: 8, fontWeight: 700, color: PALETTE.CRITICAL, textTransform: "uppercase" }}>Condition</span></div>
                    <div style={{ fontSize: 9, fontWeight: 800, color: PALETTE.CRITICAL, lineHeight: 1.2 }}>DRY AIR INTRUSION</div>
                  </div>
                </div>
              </div>
              <div style={{ display: "flex", gap: 12, marginBottom: 14 }}>
                <div style={{ width: 2, background: `linear-gradient(to top, ${PALETTE.LOW}, ${PALETTE.CRITICAL})`, borderRadius: 1, margin: "4px 0 4px 6px", position: "relative", minHeight: 100 }}>
                  <div style={{ width: 8, height: 8, borderRadius: "50%", background: PALETTE.LOW, position: "absolute", bottom: -4, left: -3, border: "2px solid #fff" }} />
                  <div style={{ width: 8, height: 8, borderRadius: "50%", background: PALETTE.CRITICAL, position: "absolute", top: -4, left: -3, border: "2px solid #fff" }} />
                </div>
                <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 10 }}>
                  <div style={{ background: "#fef2f2", border: `1px solid ${PALETTE.BORDER}`, borderRadius: 6, padding: "8px 10px" }}>
                    <div style={{ fontSize: 9, fontWeight: 700, color: PALETTE.CRITICAL, textTransform: "uppercase", marginBottom: 4 }}>Grid Altitude (150ft)</div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}><span style={{ fontSize: 20, fontWeight: 800, color: PALETTE.CRITICAL }}>{tLineMs.toFixed(1)}</span><span style={{ fontSize: 11, fontWeight: 600, color: PALETTE.CRITICAL }}>m/s</span></div>
                    <div style={{ fontSize: 9, color: PALETTE.TEXT_SECONDARY, marginTop: 2 }}>{tLine.wind_speed_mph} mph | {tLine.wind_dir}</div>
                    <div style={{ fontSize: 9, color: PALETTE.TEXT_SECONDARY, marginTop: 3 }}>u: {tLine.u_component} m/s | v: {tLine.v_component} m/s</div>
                  </div>
                  <div style={{ background: "#f0fdf4", border: `1px solid ${PALETTE.BORDER}`, borderRadius: 6, padding: "8px 10px" }}>
                    <div style={{ fontSize: 9, fontWeight: 700, color: PALETTE.LOW, textTransform: "uppercase", marginBottom: 4 }}>Surface (10ft)</div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}><span style={{ fontSize: 20, fontWeight: 800, color: PALETTE.LOW }}>{surfMs.toFixed(1)}</span><span style={{ fontSize: 11, fontWeight: 600, color: PALETTE.LOW }}>m/s</span></div>
                    <div style={{ fontSize: 9, color: PALETTE.TEXT_SECONDARY, marginTop: 2 }}>{surface.wind_speed_mph} mph | {surface.wind_dir}</div>
                    <div style={{ fontSize: 9, color: PALETTE.TEXT_SECONDARY, marginTop: 3 }}>u: {surface.u_component} m/s | v: {surface.v_component} m/s</div>
                  </div>
                </div>
              </div>
              <div style={{ background: "#fef2f2", border: `1px solid ${PALETTE.BORDER}`, borderRadius: 6, padding: "8px 10px", display: "flex", gap: 8, alignItems: "flex-start" }}>
                <AlertTriangle size={14} color={PALETTE.CRITICAL} style={{ flexShrink: 0, marginTop: 1 }} />
                <div style={{ fontSize: 10, color: PALETTE.CRITICAL, fontWeight: 500, lineHeight: 1.35, fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif" }}>CRITICAL SHEAR THREAT: High-altitude wind speeds exceed safe operational limits for transmission infrastructure.</div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

function PanelToggle({ checked, onChange, label, accent = "#0f172a" }: { checked: boolean; onChange: (c: boolean) => void; label: string; accent?: string; dimWhenOff?: boolean; }) {
  return (
    <button onClick={() => onChange(!checked)} style={{ width: "100%", padding: "10px 14px", cursor: "pointer", background: checked ? accent : "transparent", color: checked ? "#ffffff" : "#334155", border: checked ? `1px solid ${accent}` : `1px solid ${PALETTE.BORDER}`, borderRadius: 8, fontSize: 13, fontWeight: 600, textAlign: "left", transition: "all 0.15s ease", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
      {label}
      {checked && <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>}
    </button>
  );
}

function TagPill({ icon, label, value, bg, border, labelColor, valueColor }: { icon: React.ReactNode; label: string; value: string; bg: string; border: string; labelColor: string; valueColor: string; }) {
  return (
    <div style={{ background: bg, border: `1px solid ${border}`, borderRadius: 10, padding: "8px 6px", textAlign: "center" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 3, marginBottom: 2 }}>{icon}<span style={{ fontSize: 9, fontWeight: 700, color: labelColor, textTransform: "uppercase" }}>{label}</span></div>
      <div style={{ fontSize: 13, fontWeight: 700, color: valueColor }}>{value}</div>
    </div>
  );
}

function ActionRow({ icon, iconBg, title, sub, ctaLabel, ctaBg, ctaColor }: { icon: React.ReactNode; iconBg: string; title: string; sub: string; ctaLabel?: string; ctaBg?: string; ctaColor?: string; }) {
  return (
    <div style={{ background: "#fff", border: `1px solid ${PALETTE.BORDER}`, borderRadius: 12, padding: "14px 16px", display: "flex", alignItems: "center", gap: 12, cursor: "pointer" }}>
      <div style={{ width: 36, height: 36, borderRadius: 10, background: iconBg, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 16, flexShrink: 0 }}>{icon}</div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: PALETTE.TEXT_PRIMARY, marginBottom: 2 }}>{title}</div>
        <div style={{ fontSize: 11, color: PALETTE.TEXT_SECONDARY, lineHeight: 1.35 }}>{sub}</div>
      </div>
      {ctaLabel && <button style={{ padding: "6px 14px", borderRadius: 8, border: "none", cursor: "pointer", background: ctaBg ?? PALETTE.CARD_BG, color: ctaColor ?? PALETTE.TEXT_PRIMARY, fontSize: 11, fontWeight: 600, whiteSpace: "nowrap", flexShrink: 0 }}>{ctaLabel}</button>}
    </div>
  );
}