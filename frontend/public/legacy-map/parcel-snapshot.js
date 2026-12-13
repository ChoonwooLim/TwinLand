// Hanam BLK-W / BLK-E — virtual grading study, EPSG:4326. Not a cadastral survey.
// Only the two design outlines are exported. No source attributes or interior data.
(() => {
  window.TwinlandSites = {"hanam":{"center":[37.547607,127.20216],"zoom":16,"label":"하남 덕풍동","feature":{"type":"Feature","properties":{},"geometry":{"type":"MultiPolygon","coordinates":[[[[127.1990331,37.5471773],[127.199648,37.547458899999995],[127.2000369,37.547625],[127.20033459999999,37.5477975],[127.200549,37.547934999999995],[127.2008681,37.548022599999996],[127.2012601,37.5481124],[127.2014191,37.5481616],[127.2014995,37.548140499999995],[127.2017202,37.5477723],[127.2018519,37.547635799999995],[127.2020876,37.5473977],[127.20189789999999,37.5473311],[127.20188549999999,37.5473281],[127.2015651,37.5472804],[127.20150029999999,37.5472715],[127.2012532,37.5472529],[127.20131719999999,37.5471307],[127.2010086,37.5470318],[127.20065299999999,37.5462734],[127.20039299999999,37.546444099999995],[127.2001449,37.5466197],[127.2000494,37.546669699999995],[127.19985679999999,37.546796199999996],[127.19972089999999,37.5468614],[127.1994969,37.5468568],[127.1993414,37.5468714],[127.19922489999999,37.5469614],[127.1990331,37.5471773]]],[[[127.2054694,37.5482295],[127.2054012,37.548201999999996],[127.2051999,37.5480395],[127.2046793,37.547260699999995],[127.2046496,37.547241],[127.2043686,37.547359799999995],[127.2041015,37.5474403],[127.2039377,37.5474619],[127.20351579999999,37.5474823],[127.2034747,37.5474637],[127.2034544,37.5473466],[127.20341789999999,37.547307499999995],[127.2033348,37.547265599999996],[127.2032144,37.547407899999996],[127.2030174,37.5476515],[127.20295499999999,37.547726399999995],[127.2026605,37.548438],[127.20270769999999,37.5484978],[127.2032857,37.5485501],[127.2037594,37.548457299999995],[127.20430239999999,37.5483471],[127.20476989999999,37.5482927],[127.2053948,37.5482465],[127.2054694,37.5482295]]]]}}},"yeoju":{"center":[37.405279,127.649891],"zoom":16,"label":"여주 상교리"}};
  // Historical 2D project map. Digitized along the visible stroke and registered
  // by matching roads and buildings to the current base. Approximate display only.
  // Do not use these to calculate title, area, zoning or permit boundaries.
  const reference = {"384-18":{"type":"Feature","properties":{},"geometry":{"type":"Polygon","coordinates":[[[127.646579,37.403313],[127.646696,37.403072],[127.648206,37.402583],[127.649102,37.402828],[127.650046,37.402725],[127.650771,37.403205],[127.651026,37.404362],[127.650425,37.404475],[127.648937,37.405015],[127.647881,37.405308],[127.647405,37.404856],[127.646744,37.404754],[127.646637,37.40428],[127.646579,37.403313]]]}},"산31":{"type":"Feature","properties":{},"geometry":{"type":"Polygon","coordinates":[[[127.650942,37.407178],[127.651336,37.406568],[127.652663,37.404474],[127.65311,37.405176],[127.653045,37.405852],[127.653203,37.40683],[127.653174,37.407217],[127.65296,37.407382],[127.652368,37.407975],[127.651746,37.407538],[127.65126,37.407407],[127.650942,37.407178]]]}}};
  window.TwinlandFallback = {
    get(parcel) {
      if (window.ADDRESS_PREFIX?.trim() !== '경기도 여주시 북내면' || parcel.location?.trim() !== '상교리') return null;
      const lot = String(parcel.lot ?? '').replace(/\s+/g, '');
      if (!Object.hasOwn(reference, lot)) return null;
      return JSON.parse(JSON.stringify(reference[lot]));
    }
  };
})();
// Street-level entry point belongs to the TwinLand site dataset only.
(() => {
  const roads = {
    yeoju: {
      site: 'yeoju',
      lat: 37.402032,
      lng: 127.65558,
      roadKo: '상교3길',
      roadEn: 'Sanggyo 3-gil',
    },
  };
  function isActualYeojuProject() {
    // Verify we are in the actual Yeoju Sanggyo-ri project, not a custom/blank user project
    if (Array.isArray(window.PARCELS)) {
      if (window.PARCELS.length === 0) return false;
      var prefix = String(window.ADDRESS_PREFIX || '').trim();
      if (prefix && prefix.indexOf('여주') === -1) return false;
      var hasSanggyo = false;
      for (var i = 0; i < window.PARCELS.length; i++) {
        var loc = String((window.PARCELS[i] && window.PARCELS[i].location) || '').trim();
        if (loc.indexOf('상교') !== -1) {
          hasSanggyo = true;
          break;
        }
      }
      if (!hasSanggyo) return false;
      return true;
    }
    if (typeof window.ADDRESS_PREFIX === 'string' && window.ADDRESS_PREFIX.trim()) {
      return window.ADDRESS_PREFIX.indexOf('여주') !== -1;
    }
    return true;
  }

  window.TwinlandProjectRoad = (site) =>
    site === 'yeoju' && isActualYeojuProject() ? roads.yeoju : null;
})();
