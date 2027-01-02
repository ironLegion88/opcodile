# fails: 2 rows of 3
.text
sum:
    move  $v0, $zero
    li    $t0, 128            # right for 8 rows of 16 only
next:
    lw    $t1, 0($a0)
    addiu $t0, $t0, -1
    addiu $a0, $a0, 4
    addu  $v0, $v0, $t1
    bgtz  $t0, next
    jr    $ra
