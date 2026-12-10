package main

import "math"

// Arc geometry — the same MapViewTransform the mobile Map Control
// paints through (src2/app/lib/ui/ember/world_map.dart), at the
// wizard stage 800x560, centerLon 0 (landscape). This file is the
// Go-side lock on the numbers the installing page's script uses; the
// page itself draws the arc, this package proves the endpoints.
//
//   cover  = max(800/360, 560/180) = 3.111...
//   offset = ((800 - 360*cover)/2 - 0*cover, (560 - 180*cover)/2)
//          = (-160, 0)
//   project(lat, lon) = (offset.x + (lon+180)*cover,
//                        offset.y + (84-lat)/(84-(-60))*180*cover)
//
// Pins (countryPinLatLon, world_map_data.dart): IR Tehran [32.5, 54.3],
// DE Frankfurt [51.1, 10.3]. Projected: Tehran (569, 200), Frankfurt
// (432, 128) — the spec's numbers, re-derived here, not hard-coded
// from the sample (whose stand-in arc was (96,400)->(704,400)).

const (
	stageWidth  = 800.0
	stageHeight = 560.0
	latTop      = 84.0
	latBottom   = -60.0
	// ArcDotCount and ArcLift match the sample's arc language (56
	// dots, curve-mid lift 0.22x endpoint distance).
	ArcDotCount = 56
	ArcLift     = 0.22
)

// Project maps a lat/lon onto the wizard stage in pixels.
func Project(lat, lon float64) (x, y float64) {
	cover := math.Max(stageWidth/360, stageHeight/180)
	offX := (stageWidth-360*cover)/2
	offY := (stageHeight-180*cover)/2
	x = offX + (lon+180)*cover
	y = offY + (latTop-lat)/(latTop-latBottom)*180*cover
	return x, y
}

// TehranPin and FrankfurtPin are the arc endpoints in stage pixels.
func TehranPin() (x, y float64)    { return Project(32.5, 54.3) }
func FrankfurtPin() (x, y float64) { return Project(51.1, 10.3) }

// ArcDots returns the N dot positions along the quadratic bezier
// from p0 to p2 whose control point is the chord midpoint lifted
// perpendicular (up, towards smaller y) by 2*ArcLift*dist — so the
// curve's midpoint lifts ArcLift*dist above the chord, the mobile
// MapActorsPainter rule. Dot 0 is p0, dot N-1 is p2.
func ArcDots(p0, p2 [2]float64, n int) [][2]float64 {
	dx, dy := p2[0]-p0[0], p2[1]-p0[1]
	dist := math.Hypot(dx, dy)
	mx, my := (p0[0]+p2[0])/2, (p0[1]+p2[1])/2
	// Perpendicular (-dy, dx)/dist; flip so it points up (ny < 0).
	nx, ny := -dy/dist, dx/dist
	if ny > 0 {
		nx, ny = -nx, -ny
	}
	cx, cy := mx+nx*2*ArcLift*dist, my+ny*2*ArcLift*dist
	dots := make([][2]float64, n)
	for i := range dots {
		t := float64(i) / float64(n-1)
		u := 1 - t
		dots[i] = [2]float64{
			u*u*p0[0] + 2*u*t*cx + t*t*p2[0],
			u*u*p0[1] + 2*u*t*cy + t*t*p2[1],
		}
	}
	return dots
}
