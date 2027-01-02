# fails: 2 rows of 3
.text
sum:
    move  $v0, $zero
    sll   $t0, $a2, 2
row:
    move  $t1, $a0
    move  $t2, $a1            # the rows, not the columns
across:
    lw    $t3, 0($t1)
    addiu $t2, $t2, -1
    addiu $t1, $t1, 4
    addu  $v0, $v0, $t3
    bgtz  $t2, across
    addu  $a0, $a0, $t0
    addiu $a2, $a2, -1
    bgtz  $a2, row
    jr    $ra
