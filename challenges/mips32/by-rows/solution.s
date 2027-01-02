.text
sum:
    move  $v0, $zero
row:
    move  $t2, $a2
across:
    lw    $t3, 0($a0)
    addiu $t2, $t2, -1
    addiu $a0, $a0, 4         # the next word, and after the last one the next row
    addu  $v0, $v0, $t3
    bgtz  $t2, across
    addiu $a1, $a1, -1
    bgtz  $a1, row
    jr    $ra
