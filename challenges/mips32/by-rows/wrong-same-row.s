# fails: 2 rows of 3
.text
sum:
    move  $v0, $zero
row:
    move  $t1, $a0
    move  $t2, $a2
across:
    lw    $t3, 0($t1)
    addiu $t2, $t2, -1
    addiu $t1, $t1, 4
    addu  $v0, $v0, $t3
    bgtz  $t2, across
    addiu $a0, $a0, 4         # one word further, not one row
    addiu $a1, $a1, -1
    bgtz  $a1, row
    jr    $ra
