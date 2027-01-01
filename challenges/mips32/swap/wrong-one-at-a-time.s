# fails: 4 and 9
.text
    lw    $t0, 0($a0)
    sw    $t0, 0($a1)
    lw    $t0, 0($a1)
    sw    $t0, 0($a0)
