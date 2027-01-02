# fails: 4 and 9
.data
first:  .word 4
second: .word 9
.text
    lw    $t0, first
    lw    $t1, second
    sw    $t1, first
    sw    $t0, second
