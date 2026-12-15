# pink-search
Jev-less search for the TypeSafe logo

1. Split the haystack into pieces
2. Sort the pieces by how many pink pixels each has
3. Scale the needle to the size of a typical piece and count its pink pixels. For 
   the nearest-pink-count pieces in the haystack, compare the outlines with the needle

[pink-search demo](https://fox-islam.github.io/pink-search/)

Also did two other attempts:
- [density](https://fox-islam.github.io/pink-search/density.html): Similar to the above, but without counting pixels.
  Exploits the fact that the logo is much thinner than most of the other pieces on the page.
  Scales the image way down to get something like a density map, strips away all of the high-density areas, then searches through what's left
- [regex](https://fox-islam.github.io/pink-search/regex.html): Two regexes running along columns and rows of the image, one of them discards overlapping matches, the other highlights matches in whatever's left.
  The search regex is _almost_ enough to uniquely find the logo even without removing stuff, so I think there's a combination of simpler regexes to be found here. Regex golf is left as an exercise for the reader.

