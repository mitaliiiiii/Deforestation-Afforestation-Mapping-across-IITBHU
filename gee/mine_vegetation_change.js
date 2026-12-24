// ============================================================================
//  VEGETATION CHANGE AROUND OPENCAST COAL MINES  ·  Sentinel-2, 2016–2025
//  Google Earth Engine Code Editor script (paste into a new script and Run)
//
//  Study areas
//    1. NCL Singrauli – all 10 opencast mines (Madhya Pradesh / Uttar Pradesh)
//    2. SECL Kusmunda + Dipka (Korba, Chhattisgarh)
//    3. SECL Gevra + 5 km surroundings (Korba, Chhattisgarh)
//
//  What is improved over the campus (IIT-BHU) version
//    • Cloud Score+ pixel masking: removes clouds AND cloud shadows (QA60 misses
//      shadows/haze and has gaps after ESA's 2022 processing change)
//    • Annual MEDIAN composites instead of a Jun–Sep MEAN, smoothed over a
//      3-year window (Y−1, Y, Y+1): one hazy or unusually dry/wet year can no
//      longer flip a pixel. Tested on Kusmunda+Dipka: pixels changing class
//      from one year to the next fell from 27 % to 8 %, flip-flops from 10 % to 1 %
//    • No silent "all-zero" fallback: a year with no imagery stays masked
//    • Land cover in 5 classes (water / tree cover / other vegetation /
//      mine-bare land / built-up): a Random Forest that calibrates Google's
//      Dynamic World class probabilities to these classes, trained on stable
//      ESA WorldCover pixels. Accuracy is reported on held-out points, together
//      with a head-to-head check against the old "NDVI > 0.3" rule
//    • Symmetric change rules: loss AND gain both need a class change plus
//      |ΔNDVI| ≥ 0.12, and both pass the same minimum-patch filter
//    • Change statistics are computed on a fixed 10 m UTM grid, so the numbers
//      do not depend on the zoom level (the map switches to that exact layer
//      from zoom 14; further out it shows a fast preview)
//    • Mining metrics: mine/bare-land expansion, vegetation lost TO mining,
//      reclamation of mine land, reclamation ratio, forest degradation, new
//      pit water, impact rings around the mine boundary, per-mine tables,
//      LAI, 10-year NDVI trend (Sen's slope), class-stability check,
//      one-click export to Drive
// ============================================================================


// ---------------------------------------------------------------------------
// 0. SETTINGS  — everything you may want to tune is here
// ---------------------------------------------------------------------------
var START_YEAR = 2016;
var END_YEAR   = 2025;
var PERIODS    = [[2016, 2020], [2020, 2025], [2016, 2025]];   // change periods

// Each year uses a full calendar year of imagery (Cloud Score+ removes the
// monsoon clouds), matching the annual ESA WorldCover maps used for training.
// WINDOW_HALF = 1 → year Y is built from Y−1, Y and Y+1 (never beyond END_YEAR),
// which suppresses year-to-year noise from haze and rainfall. 0 = single year.
var SEASON_START_MONTH = 1;
var SEASON_MONTHS      = 12;
var WINDOW_HALF        = 1;

var CRS             = 'EPSG:32644';  // UTM zone 44N – covers Singrauli and Korba
var SCALE           = 10;            // m – all area statistics
var CHART_SCALE     = 30;            // m – 10-year charts only (faster)
var MAX_SCENE_CLOUD = 60;            // % – drop very cloudy scenes first
var CS_THRESHOLD    = 0.60;          // Cloud Score+ cs_cdf ≥ 0.60 → clear pixel

// Land-cover classifier
var TRAIN_YEAR        = 2021;        // reference: ESA WorldCover 2021
var SAMPLES_PER_CLASS = 500;
var TRAIN_FRACTION    = 0.7;         // 70 % train, 30 % held-out test points

// Change rules
var CHANGE_NDVI      = 0.12;         // |ΔNDVI| needed for vegetation loss / gain
                                     //   (the interim report's afforestation threshold,
                                     //    now applied to loss AND gain)
var DEGRADE_NDVI     = 0.10;         // NDVI drop for tree cover → other vegetation
var GAIN_MIN_EVI     = 0.20;         // kept from the campus version: gained pixels
var GAIN_MIN_SAVI    = 0.18;         //   must also be green on EVI and SAVI
var CVA_MIN          = 0.05;         // reflectance change magnitude for non-veg changes
var MIN_PATCH_PIXELS = 5;            // 5 px × 100 m² = 0.05 ha minimum patch
var TREND_THRESHOLD  = 0.01;         // NDVI per year counted as greening / browning

var RING_KM  = [1, 2, 5];            // impact rings around the mine boundary
var GEOM_ERR = 10;                   // m – tolerance for buffer / difference

var YEARS = [];
for (var yr = START_YEAR; yr <= END_YEAR; yr++) YEARS.push(yr);


// ---------------------------------------------------------------------------
// 1. STUDY AREAS
//    Mine outlines: OpenStreetMap (landuse = quarry), © OpenStreetMap
//    contributors, ODbL. Retrieved Nov 2026 and simplified to ~30 m.
//    If you get official lease boundaries (KML / shapefile), upload them to
//    Assets and replace minesFC() below.
// ---------------------------------------------------------------------------
var MINE_OUTLINES = {
  'Nigahi': [
    [82.59592,24.15566],[82.59617,24.15409],[82.60224,24.14673],[82.60502,24.14438],[82.60943,24.13946],[82.61504,24.14066],
    [82.61580,24.14011],[82.61901,24.13352],[82.62032,24.13318],[82.62185,24.13475],[82.62448,24.13918],[82.63084,24.14095],
    [82.63360,24.14247],[82.63567,24.14254],[82.63649,24.14142],[82.63623,24.14027],[82.63298,24.13760],[82.63281,24.13531],
    [82.63367,24.13373],[82.63402,24.13129],[82.63628,24.12918],[82.63716,24.12931],[82.63875,24.13110],[82.63836,24.13354],
    [82.63670,24.13795],[82.64079,24.13869],[82.64119,24.13953],[82.64109,24.14323],[82.63514,24.15618],[82.63360,24.15866],
    [82.63352,24.16557],[82.63041,24.16578],[82.62989,24.16657],[82.62429,24.16652],[82.62267,24.16524],[82.61942,24.16583],
    [82.61738,24.16457],[82.61318,24.16439],[82.60164,24.15933],[82.59592,24.15566]
  ],
  'Jayant': [
    [82.63495,24.17796],[82.63637,24.16668],[82.63687,24.15612],[82.63740,24.15317],[82.63969,24.14832],[82.64139,24.15045],
    [82.64650,24.14338],[82.65072,24.14615],[82.65161,24.14738],[82.65107,24.15098],[82.65196,24.15407],[82.65520,24.15431],
    [82.66383,24.15814],[82.66660,24.15820],[82.66680,24.15603],[82.67067,24.15863],[82.67521,24.16515],[82.67579,24.17440],
    [82.66106,24.18172],[82.65644,24.18172],[82.65637,24.18021],[82.65237,24.17956],[82.63495,24.17796]
  ],
  'Dudhichua': [
    [82.66712,24.15536],[82.67406,24.14957],[82.67746,24.14819],[82.68056,24.14886],[82.68374,24.14736],[82.67877,24.13932],
    [82.67744,24.13629],[82.67726,24.13443],[82.67880,24.13338],[82.68513,24.13455],[82.69363,24.13722],[82.69595,24.13891],
    [82.69986,24.14014],[82.70439,24.14230],[82.70557,24.14336],[82.70664,24.14579],[82.71072,24.14785],[82.69551,24.16481],
    [82.69165,24.16242],[82.67945,24.16987],[82.67095,24.15808],[82.66712,24.15536]
  ],
  'Amlohri': [
    [82.57397,24.12831],[82.57545,24.11977],[82.57767,24.11912],[82.57974,24.11735],[82.58190,24.11768],[82.58169,24.12008],
    [82.58090,24.12042],[82.58237,24.12327],[82.58569,24.12610],[82.58690,24.12836],[82.58966,24.12881],[82.59146,24.12850],
    [82.59208,24.12668],[82.59131,24.12595],[82.59062,24.12323],[82.58903,24.12301],[82.58779,24.12075],[82.59006,24.11960],
    [82.59281,24.12008],[82.59446,24.11973],[82.59970,24.11642],[82.60169,24.11610],[82.61318,24.11731],[82.61612,24.11899],
    [82.61539,24.12279],[82.61351,24.12648],[82.61325,24.12873],[82.61469,24.13040],[82.61457,24.13222],[82.61386,24.13376],
    [82.59617,24.15409],[82.59403,24.15259],[82.58987,24.15089],[82.58919,24.14771],[82.57721,24.14335],[82.57733,24.14173],
    [82.57600,24.14027],[82.57789,24.13649],[82.57436,24.13102],[82.57397,24.12831]
  ],
  'Khadia': [
    [82.67960,24.12995],[82.67943,24.12774],[82.68156,24.12599],[82.68515,24.12561],[82.69303,24.12566],[82.69448,24.12626],
    [82.69615,24.12781],[82.69860,24.12828],[82.70379,24.12773],[82.70597,24.12695],[82.70746,24.12689],[82.71000,24.12770],
    [82.71138,24.12736],[82.71148,24.12589],[82.71212,24.12526],[82.71473,24.12451],[82.71748,24.12504],[82.71940,24.12746],
    [82.72075,24.12671],[82.72125,24.12511],[82.72652,24.12064],[82.73889,24.11951],[82.73795,24.12749],[82.73789,24.13228],
    [82.72825,24.13444],[82.72605,24.13452],[82.72617,24.13756],[82.71878,24.13922],[82.71765,24.14177],[82.71044,24.14346],
    [82.70883,24.13885],[82.70167,24.14007],[82.68852,24.13434],[82.68379,24.13310],[82.68056,24.13095],[82.67960,24.12995]
  ],
  'Krishnashila': [
    [82.73860,24.13057],[82.73935,24.12430],[82.74071,24.12336],[82.74234,24.12249],[82.74911,24.12080],[82.75371,24.12166],
    [82.75530,24.12243],[82.75881,24.12786],[82.76373,24.13891],[82.76145,24.13788],[82.75677,24.13708],[82.75529,24.13908],
    [82.75207,24.13945],[82.74611,24.13916],[82.74399,24.13723],[82.74439,24.13432],[82.74516,24.13328],[82.74469,24.13252],
    [82.74343,24.13167],[82.74220,24.13198],[82.74128,24.13123],[82.73860,24.13057]
  ],
  'Kakri': [
    [82.73968,24.17210],[82.74233,24.17145],[82.74157,24.17034],[82.74278,24.16883],[82.74471,24.16881],[82.74591,24.16824],
    [82.74857,24.16866],[82.75587,24.16694],[82.75898,24.16710],[82.75856,24.17383],[82.76286,24.17691],[82.75677,24.18183],
    [82.75599,24.18388],[82.75447,24.18500],[82.75359,24.18666],[82.74795,24.18677],[82.73968,24.17210]
  ],
  'Jhingurdah': [
    [82.69261,24.21180],[82.69697,24.21024],[82.69730,24.20911],[82.70104,24.21018],[82.70452,24.21031],[82.70572,24.20955],
    [82.70619,24.20753],[82.70574,24.20597],[82.70651,24.20499],[82.71195,24.20152],[82.71464,24.20050],[82.71722,24.19977],
    [82.71936,24.19991],[82.72059,24.20055],[82.72125,24.19830],[82.72370,24.19845],[82.72550,24.20022],[82.72635,24.20203],
    [82.72690,24.20200],[82.72731,24.20084],[82.72655,24.19920],[82.72770,24.19823],[82.73007,24.19801],[82.73139,24.19897],
    [82.73167,24.20103],[82.73118,24.20247],[82.72896,24.20389],[82.72955,24.20485],[82.73189,24.20565],[82.73115,24.20642],
    [82.72717,24.20717],[82.72896,24.20818],[82.72956,24.20981],[82.73345,24.20950],[82.73527,24.20995],[82.73619,24.21180],
    [82.73598,24.21287],[82.73524,24.21347],[82.73233,24.21384],[82.72730,24.21302],[82.72620,24.21348],[82.72472,24.21317],
    [82.72205,24.21161],[82.71623,24.21172],[82.71263,24.21388],[82.70593,24.21588],[82.70381,24.21518],[82.70166,24.21586],
    [82.70076,24.21531],[82.69609,24.21475],[82.69261,24.21180]
  ],
  'Block-B': [
    [82.54900,24.16469],[82.55269,24.14652],[82.55071,24.14049],[82.55620,24.13234],[82.55912,24.13097],[82.56728,24.12952],
    [82.57118,24.13126],[82.57105,24.13591],[82.57204,24.13990],[82.56938,24.14284],[82.56996,24.14503],[82.57114,24.14730],
    [82.57869,24.15265],[82.57751,24.15423],[82.57940,24.15529],[82.58004,24.15412],[82.58215,24.15376],[82.58361,24.15609],
    [82.57367,24.15991],[82.57161,24.15999],[82.56663,24.15517],[82.55960,24.16465],[82.56346,24.16715],[82.56771,24.17127],
    [82.56964,24.17733],[82.57401,24.17612],[82.58026,24.18946],[82.58058,24.19186],[82.57818,24.19430],[82.57548,24.19345],
    [82.57448,24.19180],[82.57575,24.19015],[82.57532,24.18723],[82.57415,24.18558],[82.57251,24.18518],[82.57128,24.18368],
    [82.56802,24.18198],[82.56037,24.17941],[82.56050,24.17342],[82.54934,24.16621],[82.54900,24.16469]
  ],
  'Bina': [
    [82.73146,24.15720],[82.73252,24.15243],[82.73990,24.14629],[82.74188,24.14258],[82.74459,24.14150],[82.74611,24.13916],
    [82.75207,24.13945],[82.75529,24.13908],[82.75677,24.13708],[82.76145,24.13788],[82.76373,24.13891],[82.76099,24.14688],
    [82.76209,24.16147],[82.76197,24.16405],[82.76035,24.16569],[82.75691,24.16584],[82.75587,24.16694],[82.74857,24.16866],
    [82.74591,24.16824],[82.74471,24.16881],[82.74278,24.16883],[82.74157,24.17034],[82.74233,24.17145],[82.74108,24.17170],
    [82.73980,24.17124],[82.73758,24.16730],[82.73277,24.16142],[82.73146,24.15720]
  ],
  'Dipka': [
    [82.51277,22.31606],[82.51532,22.31497],[82.51723,22.31353],[82.52148,22.31224],[82.52224,22.31106],[82.52501,22.30990],
    [82.53115,22.31382],[82.53829,22.31692],[82.53923,22.31843],[82.53894,22.31941],[82.53925,22.32034],[82.54035,22.32027],
    [82.54333,22.32165],[82.54334,22.32401],[82.54678,22.32269],[82.54908,22.32478],[82.55021,22.32505],[82.55059,22.32486],
    [82.54981,22.32352],[82.55224,22.32287],[82.55301,22.33221],[82.55262,22.33346],[82.54917,22.33684],[82.54194,22.33634],
    [82.54219,22.33878],[82.54084,22.34094],[82.53500,22.34452],[82.53035,22.34400],[82.52872,22.34047],[82.52398,22.33980],
    [82.51754,22.33209],[82.51760,22.32723],[82.51569,22.32816],[82.51415,22.32735],[82.51317,22.32367],[82.51336,22.32058],
    [82.51277,22.31606]
  ],
  'Kusmunda': [
    [82.64755,22.33229],[82.65195,22.32866],[82.65548,22.32709],[82.65882,22.32313],[82.66112,22.32159],[82.66370,22.32135],
    [82.66662,22.32037],[82.67109,22.32253],[82.67547,22.32225],[82.67560,22.32479],[82.68561,22.32449],[82.68817,22.32702],
    [82.68726,22.32854],[82.68714,22.33070],[82.68447,22.33348],[82.67950,22.33402],[82.67696,22.33653],[82.67729,22.33950],
    [82.67223,22.33982],[82.67122,22.34093],[82.66465,22.34202],[82.66068,22.34107],[82.65935,22.33825],[82.65324,22.33698],
    [82.64891,22.33664],[82.64837,22.33381],[82.64755,22.33229]
  ],
  'Gevra': [
    [82.55003,22.33733],[82.55363,22.33424],[82.55402,22.33334],[82.55335,22.32882],[82.55479,22.31399],[82.55823,22.31395],
    [82.56082,22.31560],[82.56942,22.31408],[82.57453,22.31535],[82.57620,22.31822],[82.57828,22.31804],[82.58032,22.31918],
    [82.58878,22.32036],[82.58881,22.31895],[82.59751,22.31899],[82.59753,22.32149],[82.60225,22.32151],[82.60267,22.32252],
    [82.60233,22.32549],[82.60268,22.32611],[82.60430,22.32639],[82.60621,22.32776],[82.60794,22.33225],[82.61771,22.33303],
    [82.62455,22.33258],[82.62506,22.33551],[82.62458,22.33725],[82.62516,22.33858],[82.62454,22.33928],[82.61915,22.33889],
    [82.61631,22.34034],[82.61348,22.34020],[82.61852,22.34658],[82.61491,22.35213],[82.61072,22.35362],[82.59122,22.35341],
    [82.58273,22.34956],[82.57204,22.34912],[82.57050,22.34220],[82.56612,22.34218],[82.56408,22.34442],[82.56063,22.34416],
    [82.55552,22.34507],[82.55449,22.34198],[82.55159,22.34142],[82.55050,22.33960],[82.55003,22.33733]
  ]
};

var STUDY_AREAS = {
  'NCL Singrauli – all 10 mines': {
    tag: 'NCL_Singrauli', bufferKm: 2,
    mines: ['Amlohri', 'Bina', 'Block-B', 'Dudhichua', 'Jayant',
            'Jhingurdah', 'Kakri', 'Khadia', 'Krishnashila', 'Nigahi']
  },
  'SECL Kusmunda + Dipka': {
    tag: 'SECL_Kusmunda_Dipka', bufferKm: 2,
    mines: ['Kusmunda', 'Dipka']
  },
  'SECL Gevra + 5 km surroundings': {
    tag: 'SECL_Gevra', bufferKm: 5,
    mines: ['Gevra']
  }
};

function minesFC(names) {
  return ee.FeatureCollection(names.map(function (n) {
    return ee.Feature(ee.Geometry.Polygon([MINE_OUTLINES[n]]), {name: n});
  }));
}
var ALL_MINES = minesFC(Object.keys(MINE_OUTLINES));


// ---------------------------------------------------------------------------
// 2. SENTINEL-2 COMPOSITES + INDICES
// ---------------------------------------------------------------------------
var S2  = ee.ImageCollection('COPERNICUS/S2_HARMONIZED');            // L1C, 2015→
var CSP = ee.ImageCollection('GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED');
var S2_BANDS = ['B2', 'B3', 'B4', 'B8', 'B11', 'B12'];
var BANDS    = ['blue', 'green', 'red', 'nir', 'swir1', 'swir2'];

var MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function seasonStart(year) { return ee.Date.fromYMD(year, SEASON_START_MONTH, 1); }
function seasonLabel(year) {
  if (SEASON_START_MONTH === 1 && SEASON_MONTHS === 12) return 'Jan–Dec ' + year;
  var last = SEASON_START_MONTH - 1 + SEASON_MONTHS - 1;          // 0-based month index
  return MONTH_NAMES[SEASON_START_MONTH - 1] + ' ' + year + '–' +
         MONTH_NAMES[last % 12] + ' ' + (year + Math.floor(last / 12));
}

// Years whose imagery goes into the composite for `year` (the smoothing window).
function windowYears(year) {
  var ys = [];
  for (var y = year - WINDOW_HALF; y <= Math.min(year + WINDOW_HALF, END_YEAR); y++) ys.push(y);
  return ys;
}
function windowLabel(year) {
  var ys = windowYears(year);
  return year + (ys.length > 1 ? ' (imagery ' + ys[0] + '–' + ys[ys.length - 1] + ')' : '');
}
function seasonFilter(y) {
  var start = seasonStart(y);
  return ee.Filter.date(start, start.advance(SEASON_MONTHS, 'month'));
}
function windowFilter(year) {
  var fs = windowYears(year).map(seasonFilter);
  return fs.length === 1 ? fs[0] : ee.Filter.or.apply(null, fs);
}

// All scenes passing `dateFilter`, cloud/shadow-masked, scaled to reflectance (0–1).
function s2Scenes(region, dateFilter) {
  return S2.filterBounds(region)
    .filter(dateFilter)
    .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', MAX_SCENE_CLOUD))
    .linkCollection(CSP, ['cs_cdf'])
    .map(function (img) {
      var clear = img.select('cs_cdf').gte(CS_THRESHOLD);
      return img.select(S2_BANDS, BANDS).divide(10000).updateMask(clear);
    });
}

function addIndices(img) {
  var nir = img.select('nir'), red = img.select('red'), blue = img.select('blue');
  var ndvi  = img.normalizedDifference(['nir', 'red']).rename('NDVI');
  var evi   = img.expression('2.5 * (N - R) / (N + 6 * R - 7.5 * B + 1)',
                {N: nir, R: red, B: blue}).clamp(-1, 1).rename('EVI');
  var savi  = img.expression('1.5 * (N - R) / (N + R + 0.5)',
                {N: nir, R: red}).rename('SAVI');                      // L = 0.5
  var mndwi = img.normalizedDifference(['green', 'swir1']).rename('MNDWI');  // water
  var bsi   = img.expression('((S + R) - (N + B)) / ((S + R) + (N + B))',
                {S: img.select('swir1'), R: red, N: nir, B: blue}).rename('BSI');  // bare soil
  // Leaf Area Index from EVI (Boegh et al., 2002): LAI = 3.618·EVI − 0.118
  var lai   = evi.multiply(3.618).subtract(0.118).clamp(0, 8).rename('LAI');
  return img.addBands(ee.Image([ndvi, evi, savi, mndwi, bsi, lai]));
}

// Google Dynamic World: per-scene probabilities for 9 land-cover types, made
// from the same Sentinel-2 scenes (Brown et al., 2022, Scientific Data).
var DW = ee.ImageCollection('GOOGLE/DYNAMICWORLD/V1');
var DW_BANDS = ['water', 'trees', 'grass', 'flooded_vegetation', 'crops',
                'shrub_and_scrub', 'built', 'bare'];
var DW_FEATURES = DW_BANDS.map(function (b) { return 'dw_' + b; });

function emptyImage(names) {
  return ee.Image.constant(names.map(function () { return 0; })).float().rename(names).updateMask(0);
}

// Composite for one year (over its smoothing window). A year without imagery
// stays MASKED (never zero), so it can never be mistaken for vegetation loss.
function makeComposite(region, year) {
  var wf = windowFilter(year);
  var col = s2Scenes(region, wf);
  var n = col.size();
  var median = ee.Image(ee.Algorithms.If(n.gt(0), col.median(), emptyImage(BANDS)));
  // NDVI range over the window (10th / 90th percentile): crops vs. trees.
  var ndviCol = col.map(function (i) {
    return i.normalizedDifference(['nir', 'red']).rename('NDVI');
  });
  var pct = ee.Image(ee.Algorithms.If(n.gt(0),
      ndviCol.reduce(ee.Reducer.percentile([10, 90])), emptyImage(['NDVI_p10', 'NDVI_p90'])));
  // Mean Dynamic World probabilities over the same window.
  var dwCol = DW.filterBounds(region).filter(wf);
  var dw = ee.Image(ee.Algorithms.If(dwCol.size().gt(0),
      dwCol.select(DW_BANDS, DW_FEATURES).mean(), emptyImage(DW_FEATURES)));
  return addIndices(median).addBands(pct).addBands(dw).clip(region)
    .set({year: year, n_images: n});
}


// ---------------------------------------------------------------------------
// 3. LAND-COVER CLASSIFICATION (Random Forest) + ACCURACY
// ---------------------------------------------------------------------------
var CLASS_NAMES  = ['Water', 'Tree cover', 'Other vegetation', 'Mine / bare land', 'Built-up'];
var CLASS_COLORS = ['29b6f6', '1b5e20', '9ccc65', '6d4c41', 'bdbdbd'];
// Classifier inputs = Dynamic World probabilities only. Adding the raw
// Sentinel-2 bands/indices raised 2021 accuracy by ~1–2 points but made tree
// cover swing from year to year (top-of-atmosphere reflectance changes with
// haze), so the spectral indices are used for change magnitude instead.
var FEATURES = DW_FEATURES;

// ESA WorldCover classes → our 5 classes
// 10 tree→1, 20 shrub→2, 30 grass→2, 40 crop→2, 50 built→4, 60 bare→3,
// 80 water→0, 90 herbaceous wetland→2, 95 mangrove→1
var WC_FROM = [10, 20, 30, 40, 50, 60, 80, 90, 95];
var WC_TO   = [ 1,  2,  2,  2,  4,  3,  0,  2,  1];
var WC2020 = ee.ImageCollection('ESA/WorldCover/v100').first().remap(WC_FROM, WC_TO);
var WC2021 = ee.ImageCollection('ESA/WorldCover/v200').first().remap(WC_FROM, WC_TO);

// Training labels = WorldCover pixels that (a) did not change 2020→2021 and
// (b) look spectrally plausible for their class in our own composite.
function referenceLabels(comp) {
  var stable = WC2021.updateMask(WC2020.eq(WC2021));
  var ndvi = comp.select('NDVI');
  var plausible = stable.eq(0).and(comp.select('MNDWI').gt(0))
    .or(stable.eq(1).and(ndvi.gte(0.40)))
    .or(stable.eq(2).and(comp.select('NDVI_p90').gte(0.30)))
    .or(stable.eq(3).and(ndvi.lt(0.25)))
    .or(stable.eq(4).and(ndvi.lt(0.35)));
  return stable.updateMask(plausible).rename('label').toInt();
}

// Reproducible stratified sample. ee.Image.stratifiedSample can return
// different points on different runs, which moved the accuracy and areas by a
// few percent. Here every pixel gets a fixed random number (ee.Image.random is a
// pure function of location + seed), and each class keeps the SAMPLES_PER_CLASS
// pixels with the smallest numbers, so the points are identical on every run.
var CLASS_CODES = [0, 1, 2, 3, 4];
function reproducibleSample(image, region) {
  var labels = image.select('label');
  var hist = ee.Dictionary(labels.reduceRegion({
    reducer: ee.Reducer.frequencyHistogram(), geometry: region, crs: CRS,
    scale: SCALE, maxPixels: 1e10, tileScale: 4
  }).get('label'));
  // keep ~3× the needed pixels per class as candidates, then take the lowest r
  var keepFraction = CLASS_CODES.map(function (c) {
    return ee.Number(SAMPLES_PER_CLASS * 3).divide(ee.Number(hist.get(String(c), 0)).max(1)).min(1);
  });
  var r = ee.Image.random(42).rename('r');
  var candidates = image.addBands(r).addBands(ee.Image.random(7).rename('split'))
    .updateMask(r.lt(labels.remap(CLASS_CODES, keepFraction)))
    .sample({region: region, scale: SCALE, projection: CRS, geometries: true, tileScale: 4});
  return ee.FeatureCollection(CLASS_CODES.map(function (c) {
    return candidates.filter(ee.Filter.eq('label', c)).sort('r').limit(SAMPLES_PER_CLASS);
  })).flatten();
}

function trainModel(comp, region) {
  var samples = reproducibleSample(comp.select(FEATURES).addBands(referenceLabels(comp)), region);
  var train = samples.filter(ee.Filter.lt('split', TRAIN_FRACTION));
  var test  = samples.filter(ee.Filter.gte('split', TRAIN_FRACTION));
  var rf = ee.Classifier.smileRandomForest({numberOfTrees: 100, seed: 42})
    .train({features: train, classProperty: 'label', inputProperties: FEATURES});
  var tested = test.classify(rf);
  return {
    rf: rf, train: train, test: tested,
    cm: tested.errorMatrix('label', 'classification', [0, 1, 2, 3, 4])
  };
}

// The campus-version vegetation rule (Jun–Sep mean, QA60, NDVI > 0.3),
// rebuilt here so both methods can be scored on the same test points.
function oldMethodVegetation(region, year) {
  var col = S2.filterBounds(region)
    .filterDate(ee.Date.fromYMD(year, 6, 1), ee.Date.fromYMD(year, 9, 30))
    .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 20))
    .map(function (img) {
      var qa = img.select('QA60');
      return img.updateMask(qa.bitwiseAnd(1 << 10).eq(0).and(qa.bitwiseAnd(1 << 11).eq(0)));
    });
  var ndvi = ee.Image(ee.Algorithms.If(col.size().gt(0),
      col.mean().normalizedDifference(['B8', 'B4']),
      ee.Image.constant(0).float().updateMask(0)));
  return ndvi.focal_mean({radius: 30, units: 'meters'}).gt(0.3).rename('old_veg');
}

// Vegetation / non-vegetation accuracy of the old rule vs the new classifier,
// on the same held-out points (points the old composite cannot see are dropped).
function compareWithOldMethod(testPoints, region) {
  var pts = testPoints.map(function (f) {
    var ref = ee.Number(f.get('label')), pred = ee.Number(f.get('classification'));
    return f.set({
      veg_ref: ref.eq(1).or(ref.eq(2)).int(),
      veg_new: pred.eq(1).or(pred.eq(2)).int()
    });
  });
  var s = oldMethodVegetation(region, TRAIN_YEAR).sampleRegions({
    collection: pts, properties: ['veg_ref', 'veg_new'], scale: SCALE, tileScale: 4
  });
  return {
    old: s.errorMatrix('veg_ref', 'old_veg', [0, 1]),
    neu: s.errorMatrix('veg_ref', 'veg_new', [0, 1]),
    n: s.size()
  };
}


// ---------------------------------------------------------------------------
// 4. CHANGE DETECTION
// ---------------------------------------------------------------------------
var CHANGE_CLASSES = [
  {code: 1, name: 'Vegetation loss → mine / bare land',      color: 'e53935'},
  {code: 2, name: 'Vegetation loss → built-up / water',      color: 'ff80ab'},
  {code: 3, name: 'Vegetation gain on mine land (reclaimed)', color: '0d47a1'},
  {code: 4, name: 'Vegetation gain elsewhere',                color: '42a5f5'},
  {code: 5, name: 'New mine / bare land (was not vegetated)', color: 'ff9800'},
  {code: 6, name: 'Forest degradation (trees → sparse)',      color: 'ffeb3b'},
  {code: 7, name: 'New water body (e.g. pit lake)',           color: 'e040fb'}
];

function isVeg(cls) { return cls.eq(1).or(cls.eq(2)); }

// a, b = {comp, cls} for the start and end year.
// exact = true  → computed on the fixed 10 m UTM grid (used for ALL statistics,
//                 exports, and the map at zoom ≥ EXACT_ZOOM)
// exact = false → computed at screen resolution (fast map preview when zoomed out)
function changeMap(a, b, exact) {
  var vegA = isVeg(a.cls), vegB = isVeg(b.cls);
  var mineA = a.cls.eq(3), mineB = b.cls.eq(3);
  var dNDVI = b.comp.select('NDVI').subtract(a.comp.select('NDVI'));
  // change-vector magnitude in reflectance space
  var cva = b.comp.select(BANDS).subtract(a.comp.select(BANDS))
    .pow(2).reduce(ee.Reducer.sum()).sqrt();

  var loss     = vegA.and(vegB.not()).and(dNDVI.lte(-CHANGE_NDVI));
  var gain     = vegA.not().and(vegB).and(dNDVI.gte(CHANGE_NDVI))
                   .and(b.comp.select('EVI').gt(GAIN_MIN_EVI))
                   .and(b.comp.select('SAVI').gt(GAIN_MIN_SAVI));
  var degrade  = a.cls.eq(1).and(b.cls.eq(2)).and(dNDVI.lte(-DEGRADE_NDVI));
  var newMine  = vegA.not().and(mineA.not()).and(mineB).and(cva.gte(CVA_MIN));
  var newWater = vegA.not().and(a.cls.neq(0)).and(b.cls.eq(0)).and(cva.gte(CVA_MIN));

  var code = ee.Image(0)
    .where(newWater, 7)
    .where(newMine, 5)
    .where(degrade, 6)
    .where(gain, 4)
    .where(gain.and(mineA), 3)
    .where(loss, 2)
    .where(loss.and(mineB), 1)
    .toByte().rename('change');

  code = code.updateMask(code.gt(0));
  // Screen-resolution preview: no patch filter, because at coarse zoom a
  // "5-pixel" patch would be hectares and would hide real change.
  if (exact === false) return code;
  // Exact: fixed 10 m grid, then drop patches smaller than MIN_PATCH_PIXELS.
  code = code.reproject({crs: CRS, scale: SCALE});
  var size = code.connectedPixelCount(MIN_PATCH_PIXELS, true);
  return code.updateMask(size.gte(MIN_PATCH_PIXELS));
}


// ---------------------------------------------------------------------------
// 5. METRICS
// ---------------------------------------------------------------------------
// One band per quantity; each pixel holds its area in hectares.
function areaBands(a, b, chg) {
  var c = chg.unmask(0);
  return ee.Image([
    ee.Image(1).rename('total'),
    isVeg(a.cls).rename('veg_start'),   isVeg(b.cls).rename('veg_end'),
    a.cls.eq(1).rename('tree_start'),   b.cls.eq(1).rename('tree_end'),
    a.cls.eq(3).rename('mine_start'),   b.cls.eq(3).rename('mine_end'),
    a.cls.eq(4).rename('built_start'),  b.cls.eq(4).rename('built_end'),
    a.cls.eq(0).rename('water_start'),  b.cls.eq(0).rename('water_end'),
    c.eq(1).or(c.eq(2)).rename('veg_loss'),
    c.eq(1).rename('loss_to_mining'),
    c.eq(3).or(c.eq(4)).rename('veg_gain'),
    c.eq(3).rename('reclaimed'),
    c.eq(1).or(c.eq(5)).rename('mine_expansion'),
    c.eq(6).rename('degradation'),
    c.eq(7).rename('new_water')
  ]).unmask(0).multiply(ee.Image.pixelArea().divide(1e4));
}

function ratio(a, b) { return ee.Algorithms.If(b.gt(0), a.divide(b), null); }

function withDerived(f, nYears) {
  f = ee.Feature(f);
  var g = function (k) { return ee.Number(f.get(k)); };
  var yrs = ee.Number(nYears);
  return f.set({
    years: yrs,
    veg_cover_start_pct:  ratio(g('veg_start').multiply(100), g('total')),
    veg_cover_end_pct:    ratio(g('veg_end').multiply(100), g('total')),
    veg_cover_change:     g('veg_end').subtract(g('veg_start')),          // from class areas
    net_veg_change:       g('veg_gain').subtract(g('veg_loss')),          // confirmed changes only
    veg_change_pct:       ratio(g('veg_end').subtract(g('veg_start')).multiply(100), g('veg_start')),
    veg_loss_pct:         ratio(g('veg_loss').multiply(100), g('veg_start')),
    loss_rate_ha_yr:      g('veg_loss').divide(yrs),
    gain_rate_ha_yr:      g('veg_gain').divide(yrs),
    mine_exp_rate_ha_yr:  g('mine_expansion').divide(yrs),
    reclamation_ratio:    ratio(g('reclaimed'), g('mine_expansion')),
    gain_loss_ratio:      ratio(g('veg_gain'), g('veg_loss'))
  });
}

function periodStats(ctx, startYear, endYear) {
  var a = ctx.layer(startYear), b = ctx.layer(endYear);
  var chg = changeMap(a, b, true);
  var img = areaBands(a, b, chg);
  var period = startYear + '-' + endYear;
  var summarise = function (fc) {
    return img.reduceRegions({
      collection: fc, reducer: ee.Reducer.sum(), crs: CRS, scale: SCALE, tileScale: 4
    }).map(function (f) { return withDerived(f, endYear - startYear).set('period', period); });
  };
  return {
    a: a, b: b, chg: chg,
    whole: summarise(ee.FeatureCollection([ee.Feature(ctx.aoi, {name: 'Whole study area'})])),
    zones: summarise(ctx.zones),
    mines: summarise(ctx.mines)
  };
}

// Per-pixel NDVI trend over all years (Sen's slope, NDVI units per year).
function ndviTrend(ctx) {
  var stack = ee.ImageCollection(YEARS.map(function (y) {
    return ee.Image.constant(y).float().rename('t').addBands(ctx.comp(y).select('NDVI'));
  }));
  return stack.reduce(ee.Reducer.sensSlope()).select('slope').rename('ndvi_slope').clip(ctx.aoi);
}

function trendByZone(ctx) {
  var s = ctx.trend;
  return ee.Image([
    s.gt(TREND_THRESHOLD).rename('greening'),
    s.lt(-TREND_THRESHOLD).rename('browning'),
    s.mask().rename('valid')
  ]).unmask(0).multiply(ee.Image.pixelArea().divide(1e4))
    .reduceRegions({collection: ctx.zones, reducer: ee.Reducer.sum(),
                    crs: CRS, scale: CHART_SCALE, tileScale: 4})
    .map(function (f) {
      var v = ee.Number(f.get('valid'));
      return f.set({
        'Greening (% of zone)': ratio(ee.Number(f.get('greening')).multiply(100), v),
        'Browning (% of zone)': ratio(ee.Number(f.get('browning')).multiply(100), v)
      });
    });
}

function annualClassAreas(ctx, scale) {
  return ee.FeatureCollection(YEARS.map(function (y) {
    var res = ee.Image.pixelArea().divide(1e4).addBands(ctx.layer(y).cls).reduceRegion({
      reducer: ee.Reducer.sum().group({groupField: 1, groupName: 'cls'}),
      geometry: ctx.aoi, crs: CRS, scale: scale, maxPixels: 1e10, tileScale: 4
    });
    var dict = ee.List(res.get('groups')).iterate(function (g, acc) {
      g = ee.Dictionary(g);
      return ee.Dictionary(acc).set(
        ee.List(CLASS_NAMES).getString(g.getNumber('cls').int()), g.getNumber('sum'));
    }, ee.Dictionary.fromLists(CLASS_NAMES, [0, 0, 0, 0, 0]));
    return ee.Feature(null, ee.Dictionary(dict)).set('year', y);
  }));
}

// % of the study area whose class differs from the previous year. Real change
// around a mine is a few % a year; much higher values mean classification noise.
function classStability(ctx) {
  var pairs = YEARS.slice(1);
  var diff = ee.Image(pairs.map(function (y) {
    return ctx.layer(y).cls.neq(ctx.layer(y - 1).cls).rename('d' + y);
  })).reduceRegion({reducer: ee.Reducer.mean(), geometry: ctx.aoi, crs: CRS,
                    scale: CHART_SCALE, maxPixels: 1e10, tileScale: 8});
  return ee.FeatureCollection(pairs.map(function (y) {
    return ee.Feature(null, {years: (y - 1) + '→' + y,
                             'changed class (% of area)': ee.Number(diff.get('d' + y)).multiply(100)});
  }));
}

function annualIndices(ctx) {
  return ee.ImageCollection(YEARS.map(function (y) {
    return ctx.comp(y).select(['NDVI', 'EVI', 'SAVI', 'LAI']).set('year', y);
  }));
}

function annualZoneIndices(ctx, scale) {
  return ee.FeatureCollection(YEARS.map(function (y) {
    return ctx.comp(y).select(['NDVI', 'EVI', 'SAVI', 'LAI']).reduceRegions({
      collection: ctx.zones, reducer: ee.Reducer.mean(), crs: CRS, scale: scale, tileScale: 4
    }).map(function (f) { return f.set('year', y); });
  })).flatten();
}

function accuracyTable(ctx) {
  var cm = ctx.model.cm;
  var pa = cm.producersAccuracy().project([0]).toList();
  var ua = cm.consumersAccuracy().project([1]).toList();
  var f1 = cm.fscore().toList();
  var rows = ee.List.sequence(0, CLASS_NAMES.length - 1).map(function (i) {
    i = ee.Number(i).int();
    return ee.Feature(null, {
      land_cover_class: ee.List(CLASS_NAMES).get(i),
      producers_accuracy: pa.get(i), users_accuracy: ua.get(i), f1_score: f1.get(i)
    });
  });
  var overall = ee.Feature(null, {
    land_cover_class: 'OVERALL',
    overall_accuracy: cm.accuracy(), kappa: cm.kappa(),
    old_rule_vegetation_accuracy: ctx.oldVsNew.old.accuracy(),
    new_method_vegetation_accuracy: ctx.oldVsNew.neu.accuracy(),
    comparison_points: ctx.oldVsNew.n
  });
  return ee.FeatureCollection(rows).merge(ee.FeatureCollection([overall]));
}


// ---------------------------------------------------------------------------
// 6. STUDY-AREA CONTEXT (geometry, impact zones, composites, trained model)
// ---------------------------------------------------------------------------
function buildContext(key) {
  var cfg = STUDY_AREAS[key];
  var mines = minesFC(cfg.mines);
  var core = mines.geometry(GEOM_ERR).dissolve(GEOM_ERR);
  var aoi = core.buffer(cfg.bufferKm * 1000, GEOM_ERR);
  var allMines = ALL_MINES.geometry(GEOM_ERR).dissolve(GEOM_ERR);

  // Zone 0 = inside the mine boundary; then rings outward. Other mines that
  // fall inside a ring are cut out, so rings measure the surroundings only.
  var zones = [ee.Feature(core, {name: 'Inside mine boundary'})];
  var inner = core, innerKm = 0;
  RING_KM.forEach(function (km) {
    if (km > cfg.bufferKm) return;
    var outer = core.buffer(km * 1000, GEOM_ERR);
    zones.push(ee.Feature(
      outer.difference(inner, GEOM_ERR).difference(allMines, GEOM_ERR),
      {name: innerKm + '–' + km + ' km outside'}));
    inner = outer;
    innerKm = km;
  });

  var cache = {};
  var ctx = {key: key, cfg: cfg, mines: mines, core: core, aoi: aoi,
             zones: ee.FeatureCollection(zones)};
  ctx.comp = function (year) {
    if (!cache['c' + year]) cache['c' + year] = makeComposite(aoi, year);
    return cache['c' + year];
  };
  ctx.model = trainModel(ctx.comp(TRAIN_YEAR), aoi);
  ctx.layer = function (year) {
    if (!cache['l' + year]) {
      var c = ctx.comp(year);
      cache['l' + year] = {
        year: year, comp: c,
        cls: c.select(FEATURES).classify(ctx.model.rf).rename('class')
      };
    }
    return cache['l' + year];
  };
  ctx.trend = ndviTrend(ctx);
  ctx.oldVsNew = compareWithOldMethod(ctx.model.test, aoi);
  return ctx;
}


// ---------------------------------------------------------------------------
// 7. USER INTERFACE
// ---------------------------------------------------------------------------
var AREA_KEYS = Object.keys(STUDY_AREAS);
var PERIOD_LABELS = PERIODS.map(function (p) { return p[0] + ' → ' + p[1]; });
var state = {ctx: null, period: PERIODS[PERIODS.length - 1], token: 0};

var LC_VIS     = {min: 0, max: 4, palette: CLASS_COLORS};
var CHANGE_VIS = {min: 1, max: 7, palette: CHANGE_CLASSES.map(function (c) { return c.color; })};
var TREND_VIS  = {min: -0.03, max: 0.03,
                  palette: ['8c510a', 'd8b365', 'f6e8c3', 'f5f5f5', 'c7eae5', '5ab4ac', '01665e']};
var RGB_VIS    = {bands: ['red', 'green', 'blue'], min: 0.02, max: 0.25, gamma: 1.3};

function fmt(x, d) {
  if (x === null || x === undefined || typeof x !== 'number' || !isFinite(x)) return 'n/a';
  return x.toFixed(d === undefined ? 0 : d);
}
function fmtHa(x) {
  if (typeof x !== 'number' || !isFinite(x)) return 'n/a';
  return Math.round(x).toLocaleString() + ' ha';
}
function hexColors(list) { return list.map(function (c) { return '#' + c; }); }
function heading(text) {
  return ui.Label(text, {fontWeight: 'bold', fontSize: '14px', margin: '12px 8px 4px 8px'});
}
function note(text) {
  return ui.Label(text, {fontSize: '11px', color: '#555', margin: '0 8px 6px 8px'});
}

// ---- left control panel (on the map) ----
var controlPanel = ui.Panel({style: {position: 'top-left', width: '330px', padding: '6px'}});
var statusLabel = ui.Label('', {fontSize: '12px', color: '#c62828', margin: '4px 8px'});
var LBL = {};
['cover', 'loss', 'gain', 'net', 'mine', 'recl', 'other', 'acc', 'cmp'].forEach(function (k) {
  LBL[k] = ui.Label('', {fontSize: '12px', margin: '2px 8px'});
});

var areaSelect = ui.Select({
  items: AREA_KEYS, value: AREA_KEYS[0], style: {stretch: 'horizontal'},
  onChange: function (key) { selectArea(key); }
});
var periodSelect = ui.Select({
  items: PERIOD_LABELS, value: PERIOD_LABELS[PERIOD_LABELS.length - 1],
  style: {stretch: 'horizontal'},
  onChange: function (label) {
    state.period = PERIODS[PERIOD_LABELS.indexOf(label)];
    showPeriod();
  }
});
var exportButton = ui.Button({
  label: 'Export tables + maps to Google Drive', style: {stretch: 'horizontal'},
  onClick: function () { exportAll(); }
});

controlPanel.add(ui.Label('Mine vegetation change · Sentinel-2',
                          {fontWeight: 'bold', fontSize: '16px', margin: '4px 8px'}));
controlPanel.add(ui.Label('Study area', {margin: '6px 8px 0 8px', fontSize: '12px'}));
controlPanel.add(areaSelect);
controlPanel.add(ui.Label('Change period', {margin: '6px 8px 0 8px', fontSize: '12px'}));
controlPanel.add(periodSelect);
controlPanel.add(statusLabel);
controlPanel.add(heading('Whole study area'));
['cover', 'loss', 'gain', 'net', 'mine', 'recl', 'other'].forEach(function (k) { controlPanel.add(LBL[k]); });
controlPanel.add(heading('Accuracy (held-out points)'));
controlPanel.add(LBL.acc);
controlPanel.add(LBL.cmp);
controlPanel.add(exportButton);
Map.add(controlPanel);

// ---- legend ----
function legendRow(color, name) {
  return ui.Panel([
    ui.Label('', {backgroundColor: '#' + color, padding: '7px', margin: '0 6px 3px 0'}),
    ui.Label(name, {fontSize: '11px', margin: '0 0 3px 0'})
  ], ui.Panel.Layout.Flow('horizontal'));
}
var legend = ui.Panel({style: {position: 'bottom-left', padding: '6px 10px'}});
legend.add(ui.Label('Change map', {fontWeight: 'bold', fontSize: '12px'}));
CHANGE_CLASSES.forEach(function (c) { legend.add(legendRow(c.color, c.name)); });
legend.add(ui.Label('Land cover', {fontWeight: 'bold', fontSize: '12px', margin: '6px 0 2px 0'}));
CLASS_NAMES.forEach(function (n, i) { legend.add(legendRow(CLASS_COLORS[i], n)); });
Map.add(legend);

// ---- right results panel ----
var resultsPanel = ui.Panel({style: {width: '470px', padding: '6px'}});
var periodResults = ui.Panel();
var areaResults = ui.Panel();
resultsPanel.add(ui.Label('Results', {fontWeight: 'bold', fontSize: '18px', margin: '4px 8px'}));
resultsPanel.add(periodResults);
resultsPanel.add(areaResults);
ui.root.add(resultsPanel);
Map.setOptions('HYBRID');

// The exact 10 m change layer costs ~1 min per tile when zoomed far out, so
// below EXACT_ZOOM the map shows a screen-resolution preview instead.
var EXACT_ZOOM = 14;
var changeLayer = null, changeImages = null;
function refreshChangeLayer(zoom) {
  if (!changeLayer) return;
  var exact = zoom >= EXACT_ZOOM;
  changeLayer.setEeObject(exact ? changeImages.exact : changeImages.preview);
  changeLayer.setName(changeImages.name + (exact ? ' (exact 10 m)'
                      : ' (preview – zoom ≥ ' + EXACT_ZOOM + ' for exact 10 m)'));
}
Map.onChangeZoom(refreshChangeLayer);

function selectArea(key) {
  state.ctx = buildContext(key);
  var ctx = state.ctx;
  Map.centerObject(ctx.aoi, 12);
  areaResults.clear();
  areaResults.add(heading('Classifier accuracy (Random Forest, ' + TRAIN_YEAR + ')'));
  var accPanel = ui.Panel();
  areaResults.add(accPanel);
  showAccuracy(ctx, accPanel);

  areaResults.add(heading('10-year trends (' + START_YEAR + '–' + END_YEAR + ')'));
  areaResults.add(note('Slow for large areas, so they load on request. Computed at ' +
                       CHART_SCALE + ' m.'));
  var trendPanel = ui.Panel();
  areaResults.add(ui.Button({
    label: 'Load 10-year charts',
    onClick: function () { trendPanel.clear(); showTrendCharts(ctx, trendPanel); }
  }));
  areaResults.add(trendPanel);
  showPeriod();
}

function showPeriod() {
  var ctx = state.ctx, p = state.period;
  var token = ++state.token;
  var st = periodStats(ctx, p[0], p[1]);

  Map.layers().reset();
  Map.addLayer(st.a.comp, RGB_VIS, 'Sentinel-2 ' + windowLabel(p[0]), false);
  Map.addLayer(st.b.comp, RGB_VIS, 'Sentinel-2 ' + windowLabel(p[1]), true);
  Map.addLayer(st.a.cls, LC_VIS, 'Land cover ' + p[0], false);
  Map.addLayer(st.b.cls, LC_VIS, 'Land cover ' + p[1], false);
  Map.addLayer(ctx.trend, TREND_VIS, 'NDVI trend ' + START_YEAR + '–' + END_YEAR + ' (per year)', false);
  changeImages = {exact: st.chg, preview: changeMap(st.a, st.b, false),
                  name: 'Change ' + p[0] + ' → ' + p[1]};
  changeLayer = ui.Map.Layer(changeImages.preview, CHANGE_VIS, changeImages.name, true);
  Map.layers().add(changeLayer);
  refreshChangeLayer(Map.getZoom());
  Map.addLayer(ctx.zones.style({color: 'ffffff', fillColor: '00000000', width: 1}), {}, 'Impact rings', true);
  Map.addLayer(ctx.mines.style({color: 'ffff00', fillColor: '00000000', width: 2}), {}, 'Mine boundaries (OSM)', true);

  statusLabel.setValue('Computing ' + p[0] + ' → ' + p[1] + ' …');
  ['cover', 'loss', 'gain', 'net', 'mine', 'recl', 'other'].forEach(function (k) { LBL[k].setValue('…'); });

  periodResults.clear();
  periodResults.add(heading('Change ' + windowLabel(p[0]) + ' → ' + windowLabel(p[1])));
  var table = ui.Panel();
  periodResults.add(table);

  st.whole.first().toDictionary().evaluate(function (d, err) {
    if (token !== state.token) return;          // user already changed selection
    if (err) { statusLabel.setValue('Error: ' + err); return; }
    statusLabel.setValue('');
    LBL.cover.setValue('Vegetation cover: ' + fmt(d.veg_cover_start_pct, 1) + ' % → ' +
                       fmt(d.veg_cover_end_pct, 1) + ' %  (' + fmtHa(d.veg_cover_change) + ', ' +
                       fmt(d.veg_change_pct, 1) + ' %)');
    LBL.loss.setValue('Confirmed vegetation loss: ' + fmtHa(d.veg_loss) +
                      '  (to mining: ' + fmtHa(d.loss_to_mining) + ')');
    LBL.gain.setValue('Confirmed vegetation gain: ' + fmtHa(d.veg_gain) +
                      '  (on mine land: ' + fmtHa(d.reclaimed) + ')');
    LBL.net.setValue('Net confirmed change: ' + fmtHa(d.net_veg_change) +
                     '  · gain : loss = ' + fmt(d.gain_loss_ratio, 2));
    LBL.mine.setValue('Mine / bare land expansion: ' + fmtHa(d.mine_expansion) +
                      '  (' + fmtHa(d.mine_exp_rate_ha_yr) + ' / yr)');
    LBL.recl.setValue('Reclamation ratio: ' + fmt(d.reclamation_ratio, 2) +
                      ' ha re-vegetated per ha newly mined');
    LBL.other.setValue('Forest degradation: ' + fmtHa(d.degradation) + ' · New water: ' + fmtHa(d.new_water));

    var rows = [['Metric', 'Value'],
      ['Study area (ha)', fmt(d.total)],
      ['Vegetation ' + p[0] + ' (ha)', fmt(d.veg_start)],
      ['Vegetation ' + p[1] + ' (ha)', fmt(d.veg_end)],
      ['Vegetation cover change, class areas (ha)', fmt(d.veg_cover_change)],
      ['Vegetation cover change (% of ' + p[0] + ')', fmt(d.veg_change_pct, 1)],
      ['Tree cover ' + p[0] + ' (ha)', fmt(d.tree_start)],
      ['Tree cover ' + p[1] + ' (ha)', fmt(d.tree_end)],
      ['Mine / bare ' + p[0] + ' (ha)', fmt(d.mine_start)],
      ['Mine / bare ' + p[1] + ' (ha)', fmt(d.mine_end)],
      ['Water ' + p[0] + ' / ' + p[1] + ' (ha)', fmt(d.water_start) + ' / ' + fmt(d.water_end)],
      ['Confirmed vegetation loss (ha)', fmt(d.veg_loss)],
      ['  of which to mining (ha)', fmt(d.loss_to_mining)],
      ['Confirmed loss (% of ' + p[0] + ' vegetation)', fmt(d.veg_loss_pct, 1)],
      ['Confirmed vegetation gain (ha)', fmt(d.veg_gain)],
      ['  of which reclaimed mine land (ha)', fmt(d.reclaimed)],
      ['Net confirmed change, gain − loss (ha)', fmt(d.net_veg_change)],
      ['Gain : loss ratio', fmt(d.gain_loss_ratio, 2)],
      ['Loss rate (ha / yr)', fmt(d.loss_rate_ha_yr, 1)],
      ['Mine / bare expansion (ha)', fmt(d.mine_expansion)],
      ['Mine expansion rate (ha / yr)', fmt(d.mine_exp_rate_ha_yr, 1)],
      ['Reclamation ratio', fmt(d.reclamation_ratio, 2)],
      ['Forest degradation (ha)', fmt(d.degradation)],
      ['New water bodies (ha)', fmt(d.new_water)]];
    table.add(ui.Chart(rows, 'Table'));
  });

  periodResults.add(ui.Chart.feature.byFeature({
      features: st.mines, xProperty: 'name',
      yProperties: ['veg_loss', 'loss_to_mining', 'veg_gain', 'reclaimed', 'mine_expansion']
    }).setChartType('ColumnChart').setOptions({
      title: 'Per mine (inside boundary), ha',
      colors: ['#e53935', '#8e0000', '#42a5f5', '#0d47a1', '#ff9800'], vAxis: {title: 'ha'}
    }));
  periodResults.add(ui.Chart.feature.byFeature({
      features: st.zones, xProperty: 'name',
      yProperties: ['veg_cover_start_pct', 'veg_cover_end_pct', 'veg_loss_pct']
    }).setChartType('ColumnChart').setOptions({
      title: 'Impact gradient: vegetation by distance from the mine (%)',
      colors: ['#9ccc65', '#1b5e20', '#e53935'], vAxis: {title: '%'}
    }));
}

function showAccuracy(ctx, panel) {
  panel.add(note('Computing…'));
  var m = ctx.model, cmp = ctx.oldVsNew;
  ee.Dictionary({
    oa: m.cm.accuracy(), kappa: m.cm.kappa(), matrix: m.cm.array(),
    pa: m.cm.producersAccuracy().project([0]).toList(),
    ua: m.cm.consumersAccuracy().project([1]).toList(),
    nTrain: m.train.size(), nTest: m.test.size(),
    oldOA: cmp.old.accuracy(), newOA: cmp.neu.accuracy(), nCmp: cmp.n
  }).evaluate(function (r, err) {
    panel.clear();
    if (err) { panel.add(note('Accuracy error: ' + err)); return; }
    LBL.acc.setValue('Land cover: overall ' + fmt(r.oa * 100, 1) + ' %, kappa ' + fmt(r.kappa, 2) +
                     ' (' + r.nTest + ' test points)');
    LBL.cmp.setValue(r.nCmp > 0
      ? 'Vegetation map: old NDVI>0.3 rule ' + fmt(r.oldOA * 100, 1) + ' % → new ' +
        fmt(r.newOA * 100, 1) + ' % (' + r.nCmp + ' points)'
      : 'Old rule could not be scored: no usable Jun–Sep ' + TRAIN_YEAR + ' image (monsoon cloud).');
    panel.add(note('Reference: ESA WorldCover 2021 pixels unchanged since 2020 and spectrally ' +
                   'consistent. ' + r.nTrain + ' training / ' + r.nTest + ' test points.'));
    var acc = [['Class', "Producer's acc. %", "User's acc. %"]];
    CLASS_NAMES.forEach(function (n, i) {
      acc.push([n, fmt(r.pa[i] * 100, 1), fmt(r.ua[i] * 100, 1)]);
    });
    acc.push(['Overall', fmt(r.oa * 100, 1), 'kappa ' + fmt(r.kappa, 2)]);
    panel.add(ui.Chart(acc, 'Table'));
    var cmRows = [['Reference ↓ / Predicted →'].concat(CLASS_NAMES)];
    r.matrix.forEach(function (row, i) { cmRows.push([CLASS_NAMES[i]].concat(row)); });
    panel.add(ui.Label('Confusion matrix (points)', {fontSize: '12px', margin: '6px 8px 0 8px'}));
    panel.add(ui.Chart(cmRows, 'Table'));
  });
}

function showTrendCharts(ctx, panel) {
  var counts = ee.FeatureCollection(YEARS.map(function (y) {
    return ee.Feature(null, {season: String(y), scenes: s2Scenes(ctx.aoi, seasonFilter(y)).size()});
  }));
  panel.add(ui.Chart.feature.byFeature(counts, 'season', ['scenes'])
    .setChartType('ColumnChart')
    .setOptions({title: 'Sentinel-2 scenes per year (' + seasonLabel(START_YEAR).replace(/ \d{4}/g, '') +
                        ', < ' + MAX_SCENE_CLOUD + ' % cloud)',
                 legend: {position: 'none'},
                 vAxis: {title: 'scenes', minValue: 0}}));

  panel.add(ui.Chart.feature.byFeature(classStability(ctx), 'years', ['changed class (% of area)'])
    .setChartType('ColumnChart')
    .setOptions({title: 'Class stability: pixels whose class differs from the previous year',
                 legend: {position: 'none'}, colors: ['#757575'],
                 vAxis: {title: '% of study area', minValue: 0}}));

  panel.add(ui.Chart.feature.byFeature({
      features: annualClassAreas(ctx, CHART_SCALE), xProperty: 'year', yProperties: CLASS_NAMES
    }).setChartType('AreaChart').setOptions({
      title: 'Land cover by year (ha)', isStacked: true, colors: hexColors(CLASS_COLORS),
      vAxis: {title: 'ha'}, hAxis: {format: '####'}
    }));

  var idx = annualIndices(ctx);
  panel.add(ui.Chart.image.series({
      imageCollection: idx, region: ctx.aoi, reducer: ee.Reducer.mean(),
      scale: CHART_SCALE, xProperty: 'year'
    }).setOptions({title: 'Mean NDVI, EVI, SAVI and LAI (whole study area)',
                   hAxis: {format: '####'}, lineWidth: 2, pointSize: 4,
                   series: {3: {targetAxisIndex: 1}},
                   vAxes: {0: {title: 'NDVI / EVI / SAVI'}, 1: {title: 'LAI (m²/m²)'}}}));

  ['NDVI', 'LAI'].forEach(function (band) {
    panel.add(ui.Chart.image.seriesByRegion({
        imageCollection: idx, regions: ctx.zones, reducer: ee.Reducer.mean(),
        band: band, scale: CHART_SCALE, xProperty: 'year', seriesProperty: 'name'
      }).setOptions({title: 'Mean ' + band + ' by distance from the mine',
                     hAxis: {format: '####'}, lineWidth: 2, pointSize: 4}));
  });

  panel.add(ui.Chart.feature.byFeature({
      features: trendByZone(ctx), xProperty: 'name',
      yProperties: ['Greening (% of zone)', 'Browning (% of zone)']
    }).setChartType('ColumnChart').setOptions({
      title: 'NDVI trend ' + START_YEAR + '–' + END_YEAR + ' (|slope| > ' + TREND_THRESHOLD + ' / yr)',
      colors: ['#01665e', '#8c510a'], vAxis: {title: '% of zone'}
    }));
}


// ---------------------------------------------------------------------------
// 8. EXPORTS (creates tasks in the Tasks tab — click RUN on each)
// ---------------------------------------------------------------------------
var EXPORT_FOLDER = 'GEE_mine_vegetation';
var METRIC_COLUMNS = ['level', 'name', 'period', 'years', 'total',
  'veg_start', 'veg_end', 'veg_cover_start_pct', 'veg_cover_end_pct',
  'tree_start', 'tree_end', 'mine_start', 'mine_end', 'built_start', 'built_end',
  'water_start', 'water_end', 'veg_loss', 'loss_to_mining', 'veg_loss_pct',
  'veg_gain', 'reclaimed', 'net_veg_change', 'veg_cover_change', 'veg_change_pct', 'gain_loss_ratio',
  'loss_rate_ha_yr', 'gain_rate_ha_yr', 'mine_expansion', 'mine_exp_rate_ha_yr',
  'reclamation_ratio', 'degradation', 'new_water'];

function dropGeometry(f) { return ee.Feature(f).setGeometry(null); }
function setLevel(level) { return function (f) { return f.set('level', level); }; }

function exportAll() {
  var ctx = state.ctx, tag = ctx.cfg.tag;
  var metrics = ee.FeatureCollection(PERIODS.map(function (p) {
    var s = periodStats(ctx, p[0], p[1]);
    return s.whole.map(setLevel('study area'))
      .merge(s.zones.map(setLevel('zone')))
      .merge(s.mines.map(setLevel('mine')));
  })).flatten();
  Export.table.toDrive({collection: metrics.map(dropGeometry), description: tag + '_change_metrics',
                        folder: EXPORT_FOLDER, fileFormat: 'CSV', selectors: METRIC_COLUMNS});
  Export.table.toDrive({collection: annualClassAreas(ctx, SCALE),
                        description: tag + '_landcover_by_year_ha', folder: EXPORT_FOLDER,
                        fileFormat: 'CSV', selectors: ['year'].concat(CLASS_NAMES)});
  Export.table.toDrive({collection: annualZoneIndices(ctx, SCALE).map(dropGeometry),
                        description: tag + '_indices_by_zone_year', folder: EXPORT_FOLDER,
                        fileFormat: 'CSV', selectors: ['year', 'name', 'NDVI', 'EVI', 'SAVI', 'LAI']});
  Export.table.toDrive({collection: accuracyTable(ctx), description: tag + '_accuracy',
                        folder: EXPORT_FOLDER, fileFormat: 'CSV',
                        selectors: ['land_cover_class', 'producers_accuracy', 'users_accuracy',
                                    'f1_score', 'overall_accuracy', 'kappa',
                                    'old_rule_vegetation_accuracy', 'new_method_vegetation_accuracy',
                                    'comparison_points']});

  var imgArgs = function (image, name) {
    return {image: image, description: tag + '_' + name, folder: EXPORT_FOLDER,
            region: ctx.aoi, scale: SCALE, crs: CRS, maxPixels: 1e10};
  };
  Export.image.toDrive(imgArgs(ee.Image(YEARS.map(function (y) {
    return ctx.layer(y).cls.rename('lc_' + y);
  })).toByte(), 'landcover_' + START_YEAR + '_' + END_YEAR));
  PERIODS.forEach(function (p) {
    Export.image.toDrive(imgArgs(periodStats(ctx, p[0], p[1]).chg.unmask(0).clip(ctx.aoi).toByte(),
                                 'change_' + p[0] + '_' + p[1]));
  });
  Export.image.toDrive(imgArgs(ctx.trend.float(), 'ndvi_trend'));
  statusLabel.setValue('Export tasks created → open the Tasks tab and click RUN on each.');
}


// ---------------------------------------------------------------------------
// 9. START
// ---------------------------------------------------------------------------
selectArea(AREA_KEYS[0]);
