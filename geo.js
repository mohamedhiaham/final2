/* The New Nurse - geographic zones, governorates, and proximity ranking.
 * Loaded before app.js; exposes window.TNNGeo.
 */
(function (global) {
  'use strict';

  const GOVERNORATES = [
    { id: 'cairo',      name_en: 'Cairo',      name_ar: 'القاهرة' },
    { id: 'giza',       name_en: 'Giza',       name_ar: 'الجيزة' },
    { id: 'alexandria', name_en: 'Alexandria', name_ar: 'الإسكندرية' },
    { id: 'qalyubia',   name_en: 'Qalyubia',   name_ar: 'القليوبية' },
    { id: 'dakahlia',   name_en: 'Dakahlia',   name_ar: 'الدقهلية' },
    { id: 'sharqia',    name_en: 'Sharqia',    name_ar: 'الشرقية' },
    { id: 'asyut', name_en: 'Asyut', name_ar: 'أسيوط' },
    { id: 'aswan', name_en: 'Aswan', name_ar: 'أسوان' },
    { id: 'beheira', name_en: 'Beheira', name_ar: 'البحيرة' },
    { id: 'benisuef', name_en: 'Beni Suef', name_ar: 'بني سويف' },
    { id: 'damietta', name_en: 'Damietta', name_ar: 'دمياط' },
    { id: 'faiyum', name_en: 'Faiyum', name_ar: 'الفيوم' },
    { id: 'gharbia', name_en: 'Gharbia', name_ar: 'الغربية' },
    { id: 'ismailia', name_en: 'Ismailia', name_ar: 'الإسماعيلية' },
    { id: 'kafrelsheikh', name_en: 'Kafr El Sheikh', name_ar: 'كفر الشيخ' },
    { id: 'luxor', name_en: 'Luxor', name_ar: 'الأقصر' },
    { id: 'matrouh', name_en: 'Matrouh', name_ar: 'مطروح' },
    { id: 'minya', name_en: 'Minya', name_ar: 'المنيا' },
    { id: 'monufia', name_en: 'Monufia', name_ar: 'المنوفية' },
    { id: 'newvalley', name_en: 'New Valley', name_ar: 'الوادي الجديد' },
    { id: 'northsinai', name_en: 'North Sinai', name_ar: 'شمال سيناء' },
    { id: 'portsaid', name_en: 'Port Said', name_ar: 'بورسعيد' },
    { id: 'qena', name_en: 'Qena', name_ar: 'قنا' },
    { id: 'redsea', name_en: 'Red Sea', name_ar: 'البحر الأحمر' },
    { id: 'sohag', name_en: 'Sohag', name_ar: 'سوهاج' },
    { id: 'southsinai', name_en: 'South Sinai', name_ar: 'جنوب سيناء' },
    { id: 'suez', name_en: 'Suez', name_ar: 'السويس' }
  ];

  const ZONES = [
    { id: 'cairo-nasr',        governorateId: 'cairo',      name_en: 'Nasr City',        name_ar: 'مدينة نصر',      lat: 30.0511, lng: 31.3656, radiusKm: 9 },
    { id: 'cairo-maadi',       governorateId: 'cairo',      name_en: 'Maadi',            name_ar: 'المعادي',        lat: 29.9603, lng: 31.2569, radiusKm: 8 },
    { id: 'cairo-heliopolis',  governorateId: 'cairo',      name_en: 'Heliopolis',       name_ar: 'مصر الجديدة',    lat: 30.0910, lng: 31.3220, radiusKm: 8 },
    { id: 'cairo-tagammoa',    governorateId: 'cairo',      name_en: 'New Cairo',        name_ar: 'التجمع الخامس',  lat: 30.0074, lng: 31.4913, radiusKm: 12 },
    { id: 'giza-dokki',        governorateId: 'giza',       name_en: 'Dokki',            name_ar: 'الدقي',          lat: 30.0380, lng: 31.2120, radiusKm: 7 },
    { id: 'giza-haram',        governorateId: 'giza',       name_en: 'Haram',            name_ar: 'الهرم',          lat: 29.9900, lng: 31.1800, radiusKm: 9 },
    { id: 'giza-october',      governorateId: 'giza',       name_en: '6th of October',   name_ar: 'السادس من أكتوبر',lat: 29.9611, lng: 30.9296, radiusKm: 14 },
    { id: 'alex-montaza',      governorateId: 'alexandria', name_en: 'Montaza',          name_ar: 'المنتزة',        lat: 31.2880, lng: 30.0150, radiusKm: 10 },
    { id: 'alex-smouha',       governorateId: 'alexandria', name_en: 'Smouha',           name_ar: 'سموحة',          lat: 31.2150, lng: 29.9500, radiusKm: 9 },
    { id: 'qalyubia-shubra',   governorateId: 'qalyubia',   name_en: 'Shubra El Kheima', name_ar: 'شبرا الخيمة',    lat: 30.1280, lng: 31.2420, radiusKm: 9 },
    { id: 'dakahlia-mansoura', governorateId: 'dakahlia',   name_en: 'Mansoura',         name_ar: 'المنصورة',       lat: 31.0400, lng: 31.3800, radiusKm: 10 },
    { id: 'sharqia-zagazig',   governorateId: 'sharqia',    name_en: 'Zagazig',          name_ar: 'الزقازيق',       lat: 30.5877, lng: 31.5020, radiusKm: 10 },
    { id: 'asyut-1', governorateId: 'asyut', name_en: 'Asyut City', name_ar: 'مدينة أسيوط', lat: 27.181, lng: 31.184, radiusKm: 10 },
    { id: 'asyut-2', governorateId: 'asyut', name_en: 'New Asyut', name_ar: 'أسيوط الجديدة', lat: 27.270, lng: 31.280, radiusKm: 10 },
    { id: 'aswan-1', governorateId: 'aswan', name_en: 'Aswan City', name_ar: 'مدينة أسوان', lat: 24.089, lng: 32.900, radiusKm: 10 },
    { id: 'aswan-2', governorateId: 'aswan', name_en: 'Kom Ombo', name_ar: 'كوم أمبو', lat: 24.476, lng: 32.928, radiusKm: 10 },
    { id: 'beheira-1', governorateId: 'beheira', name_en: 'Damanhour', name_ar: 'دمنهور', lat: 31.034, lng: 30.468, radiusKm: 10 },
    { id: 'beheira-2', governorateId: 'beheira', name_en: 'Kafr El Dawar', name_ar: 'كفر الدوار', lat: 31.134, lng: 30.129, radiusKm: 10 },
    { id: 'benisuef-1', governorateId: 'benisuef', name_en: 'Beni Suef City', name_ar: 'مدينة بني سويف', lat: 29.066, lng: 31.099, radiusKm: 10 },
    { id: 'benisuef-2', governorateId: 'benisuef', name_en: 'El Wasta', name_ar: 'الواسطى', lat: 29.338, lng: 31.205, radiusKm: 10 },
    { id: 'damietta-1', governorateId: 'damietta', name_en: 'Damietta City', name_ar: 'مدينة دمياط', lat: 31.417, lng: 31.814, radiusKm: 10 },
    { id: 'damietta-2', governorateId: 'damietta', name_en: 'New Damietta', name_ar: 'دمياط الجديدة', lat: 31.438, lng: 31.667, radiusKm: 10 },
    { id: 'faiyum-1', governorateId: 'faiyum', name_en: 'Faiyum City', name_ar: 'مدينة الفيوم', lat: 29.308, lng: 30.842, radiusKm: 10 },
    { id: 'faiyum-2', governorateId: 'faiyum', name_en: 'Sinnuris', name_ar: 'سنورس', lat: 29.407, lng: 30.867, radiusKm: 10 },
    { id: 'gharbia-1', governorateId: 'gharbia', name_en: 'Tanta', name_ar: 'طنطا', lat: 30.787, lng: 31.000, radiusKm: 10 },
    { id: 'gharbia-2', governorateId: 'gharbia', name_en: 'El Mahalla', name_ar: 'المحلة الكبرى', lat: 30.976, lng: 31.166, radiusKm: 10 },
    { id: 'ismailia-1', governorateId: 'ismailia', name_en: 'Ismailia City', name_ar: 'مدينة الإسماعيلية', lat: 30.596, lng: 32.271, radiusKm: 10 },
    { id: 'ismailia-2', governorateId: 'ismailia', name_en: 'Fayed', name_ar: 'فايد', lat: 30.327, lng: 32.299, radiusKm: 10 },
    { id: 'kafrelsheikh-1', governorateId: 'kafrelsheikh', name_en: 'Kafr El Sheikh City', name_ar: 'مدينة كفر الشيخ', lat: 31.111, lng: 30.939, radiusKm: 10 },
    { id: 'kafrelsheikh-2', governorateId: 'kafrelsheikh', name_en: 'Desouk', name_ar: 'دسوق', lat: 31.132, lng: 30.647, radiusKm: 10 },
    { id: 'luxor-1', governorateId: 'luxor', name_en: 'Luxor City', name_ar: 'مدينة الأقصر', lat: 25.687, lng: 32.640, radiusKm: 10 },
    { id: 'luxor-2', governorateId: 'luxor', name_en: 'Esna', name_ar: 'إسنا', lat: 25.293, lng: 32.554, radiusKm: 10 },
    { id: 'matrouh-1', governorateId: 'matrouh', name_en: 'Marsa Matrouh', name_ar: 'مرسى مطروح', lat: 31.352, lng: 27.237, radiusKm: 10 },
    { id: 'matrouh-2', governorateId: 'matrouh', name_en: 'El Alamein', name_ar: 'العلمين', lat: 30.830, lng: 28.955, radiusKm: 10 },
    { id: 'minya-1', governorateId: 'minya', name_en: 'Minya City', name_ar: 'مدينة المنيا', lat: 28.110, lng: 30.750, radiusKm: 10 },
    { id: 'minya-2', governorateId: 'minya', name_en: 'Mallawi', name_ar: 'ملوي', lat: 27.731, lng: 30.842, radiusKm: 10 },
    { id: 'monufia-1', governorateId: 'monufia', name_en: 'Shibin El Kom', name_ar: 'شبين الكوم', lat: 30.555, lng: 31.010, radiusKm: 10 },
    { id: 'monufia-2', governorateId: 'monufia', name_en: 'Sadat City', name_ar: 'مدينة السادات', lat: 30.381, lng: 30.533, radiusKm: 10 },
    { id: 'newvalley-1', governorateId: 'newvalley', name_en: 'Kharga', name_ar: 'الخارجة', lat: 25.452, lng: 30.546, radiusKm: 10 },
    { id: 'newvalley-2', governorateId: 'newvalley', name_en: 'Dakhla', name_ar: 'الداخلة', lat: 25.495, lng: 28.979, radiusKm: 10 },
    { id: 'northsinai-1', governorateId: 'northsinai', name_en: 'Arish', name_ar: 'العريش', lat: 31.132, lng: 33.803, radiusKm: 10 },
    { id: 'northsinai-2', governorateId: 'northsinai', name_en: 'Bir al-Abd', name_ar: 'بئر العبد', lat: 31.016, lng: 33.011, radiusKm: 10 },
    { id: 'portsaid-1', governorateId: 'portsaid', name_en: 'East Port Said City', name_ar: 'حي الشرق', lat: 31.265, lng: 32.302, radiusKm: 10 },
    { id: 'portsaid-2', governorateId: 'portsaid', name_en: 'Port Fouad', name_ar: 'بورفؤاد', lat: 31.247, lng: 32.323, radiusKm: 10 },
    { id: 'qena-1', governorateId: 'qena', name_en: 'Qena City', name_ar: 'مدينة قنا', lat: 26.155, lng: 32.716, radiusKm: 10 },
    { id: 'qena-2', governorateId: 'qena', name_en: 'Nag Hammadi', name_ar: 'نجع حمادي', lat: 26.049, lng: 32.242, radiusKm: 10 },
    { id: 'redsea-1', governorateId: 'redsea', name_en: 'Hurghada', name_ar: 'الغردقة', lat: 27.258, lng: 33.812, radiusKm: 10 },
    { id: 'redsea-2', governorateId: 'redsea', name_en: 'Safaga', name_ar: 'سفاجا', lat: 26.750, lng: 33.936, radiusKm: 10 },
    { id: 'sohag-1', governorateId: 'sohag', name_en: 'Sohag City', name_ar: 'مدينة سوهاج', lat: 26.557, lng: 31.695, radiusKm: 10 },
    { id: 'sohag-2', governorateId: 'sohag', name_en: 'Girga', name_ar: 'جرجا', lat: 26.338, lng: 31.892, radiusKm: 10 },
    { id: 'southsinai-1', governorateId: 'southsinai', name_en: 'Sharm El Sheikh', name_ar: 'شرم الشيخ', lat: 27.916, lng: 34.330, radiusKm: 10 },
    { id: 'southsinai-2', governorateId: 'southsinai', name_en: 'El Tor', name_ar: 'الطور', lat: 28.241, lng: 33.622, radiusKm: 10 },
    { id: 'suez-1', governorateId: 'suez', name_en: 'Arbaeen', name_ar: 'الأربعين', lat: 29.980, lng: 32.540, radiusKm: 10 },
    { id: 'suez-2', governorateId: 'suez', name_en: 'Ataqah', name_ar: 'عتاقة', lat: 29.950, lng: 32.470, radiusKm: 10 }
  ];

  const EARTH_RADIUS_KM = 6371;

  function toRad(deg) { return deg * Math.PI / 180; }

  function haversineKm(lat1, lng1, lat2, lng2) {
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  function zoneById(id) { return ZONES.find(z => z.id === id) || null; }
  function governorateById(id) { return GOVERNORATES.find(g => g.id === id) || null; }

  function zoneForPoint(point) {
    if (!point || typeof point !== 'object') return null;
    const lat = Number(point.lat);
    const lng = Number(point.lng);
    if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return null;

    let nearest = null;
    let inside = null;
    for (const zone of ZONES) {
      const distanceKm = haversineKm(lat, lng, zone.lat, zone.lng);
      const candidate = { zone, distanceKm, inside: distanceKm <= zone.radiusKm };
      if (!nearest || distanceKm < nearest.distanceKm) nearest = candidate;
      if (candidate.inside && (!inside || distanceKm < inside.distanceKm)) inside = candidate;
    }
    return inside || nearest;
  }

  function isFreshLocation(updatedAt, maxAgeMs) {
    const age = maxAgeMs || 60 * 60 * 1000;
    return Boolean(updatedAt) && (Date.now() - Number(updatedAt)) <= age;
  }

  function busyNurseIds(db) {
    const busy = new Set();
    for (const request of db.requests) {
      if (request.status === 'assigned' && request.nurseId) busy.add(request.nurseId);
    }
    return busy;
  }

  // Ranks nurses by: (1) same zone, (2) same governorate, (3) distance in km.
  function rankNursesForPoint(db, point, options) {
    const opts = options || {};
    if (!point) return [];
    const zoneInfo = zoneForPoint(point);
    const targetZoneId = opts.zoneId || (zoneInfo ? zoneInfo.zone.id : '');
    const targetGovId = opts.governorateId || (zoneInfo ? zoneInfo.zone.governorateId : '');
    const busy = busyNurseIds(db);

    return db.nurses
      .filter(n => n.status === 'approved' && n.location && !n.crimBlocked)
      .map(nurse => {
        const nZone = nurse.zoneId ? zoneById(nurse.zoneId) : zoneForPoint(nurse.location)?.zone || null;
        const nGovId = nZone ? nZone.governorateId : '';
        const sameZone = Boolean(targetZoneId && nurse.zoneId === targetZoneId);
        const sameGov = Boolean(targetGovId && nGovId === targetGovId);
        const distanceKm = haversineKm(
          Number(point.lat), Number(point.lng),
          Number(nurse.location.lat), Number(nurse.location.lng)
        );
        const tier = sameZone ? 0 : (sameGov ? 1 : 2);
        return {
          nurse,
          zone: nZone,
          governorate: nGovId ? governorateById(nGovId) : null,
          sameZone,
          sameGov,
          distanceKm,
          tier,
          isBusy: busy.has(nurse.id),
          freshLocation: isFreshLocation(nurse.locationUpdatedAt, opts.maxAgeMs)
        };
      })
      .sort((a, b) =>
        a.tier - b.tier ||
        Number(a.isBusy) - Number(b.isBusy) ||
        a.distanceKm - b.distanceKm
      );
  }

  // Classifies a request's zone/governorate WITHOUT auto-assigning a nurse.
  // Nurses must explicitly accept open requests.
  function classifyRequestLocation(request) {
    if (!request || !request.gps) return null;
    const zoneInfo = zoneForPoint(request.gps);
    if (!zoneInfo) return null;
    request.zoneId = zoneInfo.zone.id;
    request.governorateId = zoneInfo.zone.governorateId;
    return zoneInfo;
  }

  function rankOpenRequestsForNurse(db, nurse) {
    const busy = busyNurseIds(db);
    const nurseZone = nurse.zoneId ? zoneById(nurse.zoneId) : (nurse.location ? zoneForPoint(nurse.location)?.zone : null);
    const nurseGovId = nurseZone ? nurseZone.governorateId : '';

    return db.requests
      .filter(r => r.status === 'open')
      .map(request => {
        const sameZone = Boolean(nurseZone && request.zoneId === nurseZone.id);
        const sameGov = Boolean(nurseGovId && request.governorateId === nurseGovId);
        const distanceKm = (nurse.location && request.gps)
          ? haversineKm(Number(nurse.location.lat), Number(nurse.location.lng), Number(request.gps.lat), Number(request.gps.lng))
          : 9999;
        const tier = sameZone ? 0 : (sameGov ? 1 : 2);
        const urgencyRank = request.urgency === 'urgent' ? 0 : 1;
        return { request, sameZone, sameGov, distanceKm, tier, urgencyRank };
      })
      .filter(item => isFreshLocation(nurse.locationUpdatedAt, 15 * 60 * 1000) && item.distanceKm <= 2)
      .sort((a, b) =>
        a.tier - b.tier ||
        String(a.request.zoneId).localeCompare(String(b.request.zoneId)) ||
        a.urgencyRank - b.urgencyRank ||
        a.distanceKm - b.distanceKm
      );
  }

  global.TNNGeo = {
    GOVERNORATES,
    ZONES,
    haversineKm,
    zoneById,
    governorateById,
    zoneForPoint,
    isFreshLocation,
    busyNurseIds,
    rankNursesForPoint,
    classifyRequestLocation,
    rankOpenRequestsForNurse
  };
})(window);