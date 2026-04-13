// src/data/enrichData.ts

// Helper: Deterministic pseudo-random number generator (0 to 1) based on a seed
function seededRandom(seed: number) {
  const x = Math.sin(seed++) * 10000;
  return x - Math.floor(x);
}

export function enrichSubstations(substationsGeoJSON: any) {
  const features = substationsGeoJSON.features.map((feature: any) => {
    const props = feature.properties;

    // Extract the integer from "S-001" to use as a deterministic seed
    const idNum = parseInt(props.asset_id.replace('S-', ''), 10) || 1;
    const rand = seededRandom(idNum);

    // 1. Force an even distribution of criticality_score (0-100)
    // idNum % 4 gives us buckets: 0 (Blue), 1 (Green), 2 (Amber), 3 (Red)
    const bucket = idNum % 4;

    // Base score puts it in the middle of the tier, rand adds a little jitter (-5 to +5)
    let criticality_score = 0;
    if (bucket === 0) criticality_score = 15 + Math.floor(rand * 10) - 5;      // 10-20 (Blue: 0-25)
    if (bucket === 1) criticality_score = 38 + Math.floor(rand * 10) - 5;      // 33-43 (Green: 26-50)
    if (bucket === 2) criticality_score = 63 + Math.floor(rand * 10) - 5;      // 58-68 (Amber: 51-75)
    if (bucket === 3) criticality_score = 88 + Math.floor(rand * 10) - 5;      // 83-93 (Red: 76-100)

    // 2. Generate remaining operational data deterministically
    const risk_score = Math.floor(rand * 100);
    const capacity_mw = 50 + Math.floor(rand * 150);
    const current_load_pct = 40 + Math.floor(rand * 55); // 40% to 95%
    const infrastructure_age_years = 10 + Math.floor(rand * 40);
    const customers_served = 2000 + Math.floor(rand * 15000);
    const circuit_id = `C-${1000 + idNum}`;
    const psps_history_count = Math.floor(rand * 4);

    const vegArray = ["low", "moderate", "high"];
    const vegetation_proximity = vegArray[Math.floor(rand * 3)];

    // Mapbox strips nested objects! We MUST stringify this for the Decision Card to parse later.
    const critical_facilities = JSON.stringify({
      hospitals: bucket >= 2 ? Math.floor(rand * 2) + 1 : 0, // Force hospitals into amber/red tiers
      schools: Math.floor(rand * 4),
      water_treatment: Math.floor(rand * 2),
      fire_stations: Math.floor(rand * 2)
    });

    // ISO date within the last 2 years
    const daysAgo = Math.floor(rand * 700);
    const last_inspection = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

    return {
      ...feature,
      properties: {
        ...props,
        criticality_score,
        risk_score,
        capacity_mw,
        current_load_pct,
        infrastructure_age_years,
        customers_served,
        circuit_id,
        psps_history_count,
        vegetation_proximity,
        last_inspection,
        critical_facilities
      }
    };
  });

  return { ...substationsGeoJSON, features };
}

export function enrichTransmissionLines(linesGeoJSON: any) {
  const features = linesGeoJSON.features.map((feature: any) => {
    const props = feature.properties;

    // Use OBJECTID for the seed
    const idNum = props.OBJECTID || Math.floor(Math.random() * 1000);
    const rand = seededRandom(idNum);

    // Condition distribution: 50% good, 25% fair, 15% poor, 10% critical
    let condition = "good";
    if (rand > 0.5 && rand <= 0.75) condition = "fair";
    if (rand > 0.75 && rand <= 0.90) condition = "poor";
    if (rand > 0.90) condition = "critical";

    const conductor_height_ft = 30 + Math.floor(rand * 30); // 30ft to 60ft
    const vegetation_clearance_ft = 2 + Math.floor(rand * 20);

    const gallopArray = ["low", "moderate", "high"];
    const gallop_susceptibility = gallopArray[Math.floor(rand * 3)];

    return {
      ...feature,
      properties: {
        ...props,
        condition,
        conductor_height_ft,
        vegetation_clearance_ft,
        gallop_susceptibility
      }
    };
  });

  return { ...linesGeoJSON, features };
}
